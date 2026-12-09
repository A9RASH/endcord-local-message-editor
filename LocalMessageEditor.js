// local_message_editor/LocalMessageEditor.js
/*
 * LocalMessageEditor — Endcord Client-Side Message Editor
 * Edit any user's message client-side with IndexedDB persistence across restarts
 * and instant one-click revert back to the original message.
 */

(async function () {
    "use strict";

    if (window.__EndcordLocalMessageEditorLoaded) return;
    window.__EndcordLocalMessageEditorLoaded = true;

    const STORE_KEY = "LocalMessageEditor_overrides_v1";
    const STYLE_ID = "endcord-local-message-editor-style";
    const overrides = new Map();

    function waitForEndcord() {
        if (window.Endcord?.Webpack?.onceReady) return Promise.resolve(window.Endcord);
        return new Promise(resolve => {
            const iv = setInterval(() => {
                if (window.Endcord?.Webpack?.onceReady) {
                    clearInterval(iv);
                    resolve(window.Endcord);
                }
            }, 50);
        });
    }

    const Endcord = await waitForEndcord();
    await Endcord.Webpack.onceReady;

    const { DataStore, ContextMenu, MessageUpdater, MessageDecorations, Commands } = Endcord.Api;
    const {
        React,
        Menu,
        Modal,
        openModal,
        showToast,
        FluxDispatcher,
        MessageCache,
        MessageStore,
        SelectedChannelStore,
    } = Endcord.Webpack.Common;
    const { ModalRoot, ModalHeader, ModalContent, ModalFooter, ModalSize } = Endcord.Util || {};
    const { Button } = Endcord.Components || {};

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
            .lme-badge {
                display: inline-block;
                margin-left: 5px;
                padding: 0 4px;
                border-radius: 3px;
                font-size: 0.6875rem;
                line-height: 1.3;
                color: var(--text-muted);
                background: var(--background-modifier-accent);
                cursor: pointer;
                user-select: none;
                vertical-align: baseline;
                opacity: 0.85;
                transition: opacity 0.12s ease, color 0.12s ease;
            }
            .lme-badge:hover {
                opacity: 1;
                color: var(--text-normal);
            }
            .lme-modal-body {
                display: flex;
                flex-direction: column;
                gap: 12px;
                padding: 4px 0;
            }
            .lme-label {
                font-size: 0.75rem;
                font-weight: 700;
                text-transform: uppercase;
                letter-spacing: 0.02em;
                color: var(--header-secondary);
            }
            .lme-meta {
                font-size: 0.8125rem;
                color: var(--text-muted);
            }
            .lme-textarea {
                width: 100%;
                min-height: 120px;
                max-height: 320px;
                resize: vertical;
                box-sizing: border-box;
                padding: 10px 12px;
                border-radius: 8px;
                border: 1px solid var(--background-modifier-accent);
                background: var(--input-background, var(--background-secondary));
                color: var(--text-normal);
                font-family: inherit;
                font-size: 0.9375rem;
                line-height: 1.375;
                outline: none;
            }
            .lme-textarea:focus {
                border-color: var(--brand-500, #5865f2);
            }
            .lme-original-box {
                padding: 8px 10px;
                border-radius: 6px;
                background: var(--background-secondary-alt, var(--background-secondary));
                color: var(--text-muted);
                font-size: 0.85rem;
                line-height: 1.35;
                white-space: pre-wrap;
                word-break: break-word;
                max-height: 120px;
                overflow-y: auto;
            }
            .lme-hint {
                font-size: 0.75rem;
                color: var(--text-muted);
            }
        `;
        document.head.appendChild(style);
    }

    async function loadOverrides() {
        try {
            const saved = await DataStore.get(STORE_KEY);
            overrides.clear();
            if (saved && typeof saved === "object") {
                for (const [msgId, entry] of Object.entries(saved)) {
                    if (entry && typeof entry === "object" && typeof entry.customContent === "string") {
                        overrides.set(String(msgId), {
                            channelId: String(entry.channelId || ""),
                            customContent: entry.customContent,
                            originalContent: typeof entry.originalContent === "string" ? entry.originalContent : "",
                            author: String(entry.author || ""),
                            updatedAt: Number(entry.updatedAt || Date.now()),
                        });
                    }
                }
            }
        } catch (err) {
            console.error("[LocalMessageEditor] Failed to load overrides:", err);
        }
    }

    async function saveOverrides() {
        try {
            const payload = Object.fromEntries(overrides.entries());
            await DataStore.set(STORE_KEY, payload);
        } catch (err) {
            console.error("[LocalMessageEditor] Failed to save overrides:", err);
        }
    }

    function notifyToast(text, variant = "success") {
        try {
            if (typeof showToast === "function") {
                showToast({ text, variant, position: "bottom" });
            }
        } catch {}
    }

    function updateSingleMessage(channelId, messageId, content) {
        if (!channelId || !messageId) return false;
        try {
            if (MessageUpdater?.updateMessage) {
                MessageUpdater.updateMessage(channelId, messageId, { content });
                return true;
            }
        } catch (err) {
            console.error("[LocalMessageEditor] MessageUpdater failed:", err);
        }
        try {
            const cache = MessageCache.getOrCreate(channelId);
            if (!cache?.has(messageId)) return false;
            const nextCache = cache.update(messageId, m => m.merge({ content }));
            MessageCache.commit(nextCache);
            MessageStore.emitChange();
            return true;
        } catch (err) {
            console.error("[LocalMessageEditor] Fallback MessageCache update failed:", err);
            return false;
        }
    }

    function applyOverridesToChannel(channelId) {
        if (!channelId || overrides.size === 0) return;
        let cache;
        try {
            cache = MessageCache.getOrCreate(channelId);
        } catch {
            return;
        }
        if (!cache) return;

        let changed = false;
        let dirtyStore = false;

        for (const [msgId, entry] of overrides.entries()) {
            if (entry.channelId && entry.channelId !== channelId) continue;
            if (!cache.has(msgId)) continue;

            const msg = cache.get(msgId);
            if (!msg) continue;

            if (!entry.channelId) {
                entry.channelId = channelId;
                dirtyStore = true;
            }

            if (msg.content !== entry.customContent) {
                if (typeof msg.content === "string" && msg.content !== entry.customContent) {
                    if (entry.originalContent !== msg.content) {
                        entry.originalContent = msg.content;
                        dirtyStore = true;
                    }
                }
                cache = cache.update(msgId, m => m.merge({ content: entry.customContent }));
                changed = true;
            }
        }

        if (dirtyStore) {
            saveOverrides();
        }
        if (changed) {
            MessageCache.commit(cache);
            MessageStore.emitChange();
        }
    }

    function reapplyAllKnownChannels() {
        if (overrides.size === 0) return;
        const channels = new Set();
        const activeId = SelectedChannelStore?.getChannelId?.();
        if (activeId) channels.add(activeId);
        for (const entry of overrides.values()) {
            if (entry.channelId) channels.add(entry.channelId);
        }
        for (const chId of channels) {
            applyOverridesToChannel(chId);
        }
    }

    async function setLocalEdit(message, newContent) {
        if (!message?.id || !message?.channel_id) return;
        const msgId = String(message.id);
        const channelId = String(message.channel_id);
        const existing = overrides.get(msgId);

        const originalContent = existing
            ? existing.originalContent
            : (typeof message.content === "string" ? message.content : "");
        const author = message.author?.username || message.author?.globalName || existing?.author || "";

        overrides.set(msgId, {
            channelId,
            customContent: newContent,
            originalContent,
            author,
            updatedAt: Date.now(),
        });

        await saveOverrides();
        updateSingleMessage(channelId, msgId, newContent);
        notifyToast("Message edited client-side");
    }

    async function revertLocalEdit(channelId, messageId) {
        const msgId = String(messageId);
        const entry = overrides.get(msgId);
        if (!entry) {
            notifyToast("No local edit found for this message", "critical");
            return false;
        }

        const resolvedChannelId = String(channelId || entry.channelId || "");
        const originalContent = entry.originalContent ?? "";

        overrides.delete(msgId);
        await saveOverrides();
        if (resolvedChannelId) {
            updateSingleMessage(resolvedChannelId, msgId, originalContent);
        }
        notifyToast("Message reverted back to normal");
        return true;
    }

    async function clearAllLocalEdits() {
        if (overrides.size === 0) return 0;
        const snapshot = Array.from(overrides.entries());
        overrides.clear();
        await saveOverrides();

        const byChannel = new Map();
        for (const [msgId, entry] of snapshot) {
            if (!entry.channelId) continue;
            if (!byChannel.has(entry.channelId)) byChannel.set(entry.channelId, []);
            byChannel.get(entry.channelId).push([msgId, entry.originalContent ?? ""]);
        }

        for (const [channelId, items] of byChannel.entries()) {
            try {
                let cache = MessageCache.getOrCreate(channelId);
                if (!cache) continue;
                let changed = false;
                for (const [msgId, orig] of items) {
                    if (cache.has(msgId)) {
                        cache = cache.update(msgId, m => m.merge({ content: orig }));
                        changed = true;
                    }
                }
                if (changed) {
                    MessageCache.commit(cache);
                }
            } catch {}
        }
        MessageStore.emitChange();
        notifyToast(`Reverted ${snapshot.length} local edit(s) back to normal`);
        return snapshot.length;
    }

    function EditMessageModal({ modalProps, message }) {
        const existing = overrides.get(String(message.id));
        const [value, setValue] = React.useState(
            typeof message.content === "string" ? message.content : ""
        );
        const textareaRef = React.useRef(null);

        React.useEffect(() => {
            const el = textareaRef.current;
            if (el) {
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
            }
        }, []);

        const authorName =
            message.author?.globalName || message.author?.username || existing?.author || "Unknown user";

        const handleSave = async () => {
            await setLocalEdit(message, value);
            modalProps.onClose();
        };

        const handleRevert = async () => {
            await revertLocalEdit(message.channel_id, message.id);
            modalProps.onClose();
        };

        const body = React.createElement(
            "div",
            { className: "lme-modal-body" },
            React.createElement(
                "div",
                { className: "lme-meta" },
                `Editing message from ${authorName} client-side (only visible to you; persists across restarts).`
            ),
            React.createElement("textarea", {
                ref: textareaRef,
                className: "lme-textarea",
                value,
                onChange: e => setValue(e.target.value),
                onKeyDown: e => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        handleSave();
                    }
                },
                placeholder: "Enter client-side message text...",
            }),
            existing
                ? React.createElement(
                      React.Fragment,
                      null,
                      React.createElement("div", { className: "lme-label" }, "Original Message"),
                      React.createElement(
                          "div",
                          { className: "lme-original-box" },
                          existing.originalContent || "(empty)"
                      )
                  )
                : null,
            React.createElement("div", { className: "lme-hint" }, "Tip: Press Ctrl+Enter to save.")
        );

        if (Modal) {
            const actions = [
                {
                    text: "Cancel",
                    variant: "secondary",
                    onClick: () => modalProps.onClose(),
                },
                ...(existing
                    ? [
                          {
                              text: "Revert to Normal",
                              variant: "critical-primary",
                              onClick: handleRevert,
                          },
                      ]
                    : []),
                {
                    text: "Save",
                    variant: "primary",
                    onClick: handleSave,
                },
            ];

            return React.createElement(
                Modal,
                {
                    ...modalProps,
                    size: "md",
                    title: "Edit Message (Local)",
                    actions,
                },
                body
            );
        }

        return React.createElement(
            ModalRoot,
            { ...modalProps, size: ModalSize?.MEDIUM || "medium" },
            React.createElement(ModalHeader, null, "Edit Message (Local)"),
            React.createElement(ModalContent, null, body),
            React.createElement(
                ModalFooter,
                null,
                React.createElement(
                    Button || "button",
                    { variant: "primary", onClick: handleSave },
                    "Save"
                ),
                existing
                    ? React.createElement(
                          Button || "button",
                          { variant: "dangerPrimary", onClick: handleRevert },
                          "Revert to Normal"
                      )
                    : null,
                React.createElement(
                    Button || "button",
                    { variant: "secondary", onClick: () => modalProps.onClose() },
                    "Cancel"
                )
            )
        );
    }

    function openEditModal(message) {
        if (!message?.id) return;
        openModal(modalProps =>
            React.createElement(EditMessageModal, { modalProps, message })
        );
    }

    function patchMessageContextMenu(children, props) {
        const message = props?.message;
        if (!message?.id || !message?.channel_id) return;

        const isEdited = overrides.has(String(message.id));
        const group =
            ContextMenu.findGroupChildrenByChildId(
                ["copy-text", "edit", "reply", "mark-unread", "delete"],
                children
            ) || children;

        if (!Array.isArray(group)) return;

        const MenuItem = Menu?.MenuItem;
        if (!MenuItem) return;

        group.push(
            React.createElement(MenuItem, {
                id: "lme-edit-local",
                label: isEdited ? "Edit Local Text" : "Edit Message (Local)",
                action: () => openEditModal(message),
            })
        );

        if (isEdited) {
            group.push(
                React.createElement(MenuItem, {
                    id: "lme-revert-local",
                    label: "Revert Local Edit",
                    color: "danger",
                    action: () => revertLocalEdit(message.channel_id, message.id),
                })
            );
        }
    }

    function renderLocalBadge(props) {
        const message = props?.message;
        if (!message?.id) return null;
        if (!overrides.has(String(message.id))) return null;

        return React.createElement(
            "span",
            {
                className: "lme-badge",
                title: "Edited client-side — click to edit or revert back to normal",
                role: "button",
                onClick: e => {
                    e.stopPropagation();
                    openEditModal(message);
                },
            },
            "(local edit)"
        );
    }

    function subscribeFlux() {
        FluxDispatcher.subscribe("LOAD_MESSAGES_SUCCESS", ev => {
            const channelId = ev?.channelId;
            if (!channelId || overrides.size === 0) return;
            queueMicrotask(() => applyOverridesToChannel(String(channelId)));
        });

        FluxDispatcher.subscribe("LOAD_MESSAGES_AROUND_SUCCESS", ev => {
            const channelId = ev?.channelId;
            if (!channelId || overrides.size === 0) return;
            queueMicrotask(() => applyOverridesToChannel(String(channelId)));
        });

        FluxDispatcher.subscribe("MESSAGE_CREATE", ev => {
            const msg = ev?.message;
            if (!msg?.id || !msg?.channel_id) return;
            if (!overrides.has(String(msg.id))) return;
            queueMicrotask(() => applyOverridesToChannel(String(msg.channel_id)));
        });

        FluxDispatcher.subscribe("MESSAGE_UPDATE", ev => {
            const msg = ev?.message;
            if (!msg?.id) return;
            const entry = overrides.get(String(msg.id));
            if (!entry) return;
            if (typeof msg.content === "string" && msg.content !== entry.customContent) {
                entry.originalContent = msg.content;
                saveOverrides();
            }
            const channelId = String(msg.channel_id || entry.channelId || "");
            if (channelId) {
                queueMicrotask(() => applyOverridesToChannel(channelId));
            }
        });

        FluxDispatcher.subscribe("CHANNEL_SELECT", ev => {
            const channelId = ev?.channelId;
            if (!channelId || overrides.size === 0) return;
            queueMicrotask(() => applyOverridesToChannel(String(channelId)));
        });

        for (const evt of ["CACHE_LOADED", "CACHE_LOADED_LAZY", "CONNECTION_OPEN"]) {
            FluxDispatcher.subscribe(evt, () => {
                if (overrides.size === 0) return;
                queueMicrotask(reapplyAllKnownChannels);
            });
        }
    }

    function registerSlashCommands() {
        if (!Commands?.registerCommand || !Commands?.sendBotMessage) return;
        try {
            Commands.registerCommand(
                {
                    name: "localedits",
                    description: "List all active client-side message edits",
                    inputType: 0,
                    type: 1,
                    execute: (_args, ctx) => {
                        if (overrides.size === 0) {
                            Commands.sendBotMessage(ctx.channel.id, {
                                content: "No active client-side message edits.",
                            });
                            return;
                        }
                        const lines = Array.from(overrides.entries())
                            .slice(0, 15)
                            .map(([id, entry]) => {
                                const orig = (entry.originalContent || "(empty)")
                                    .replace(/\s+/g, " ")
                                    .slice(0, 40);
                                const custom = entry.customContent.replace(/\s+/g, " ").slice(0, 40);
                                const who = entry.author ? `@${entry.author}` : id;
                                return `• **${who}** (\`${id}\`): "${orig}" -> "${custom}"`;
                            });
                        if (overrides.size > 15) {
                            lines.push(`…and ${overrides.size - 15} more.`);
                        }
                        Commands.sendBotMessage(ctx.channel.id, {
                            content: `**Active Local Edits (${overrides.size}):**\n${lines.join("\n")}`,
                        });
                    },
                },
                "LocalMessageEditor"
            );

            Commands.registerCommand(
                {
                    name: "localclear",
                    description: "Revert all client-side message edits back to normal",
                    inputType: 0,
                    type: 1,
                    execute: async (_args, ctx) => {
                        const count = await clearAllLocalEdits();
                        Commands.sendBotMessage(ctx.channel.id, {
                            content: count
                                ? `Reverted ${count} client-side message edit(s) back to normal.`
                                : "No active client-side message edits to revert.",
                        });
                    },
                },
                "LocalMessageEditor"
            );
        } catch (err) {
            console.warn("[LocalMessageEditor] Command registration skipped:", err);
        }
    }

    injectStyles();
    await loadOverrides();
    subscribeFlux();
    ContextMenu.addContextMenuPatch("message", patchMessageContextMenu);
    MessageDecorations.addMessageDecoration("LocalMessageEditor", renderLocalBadge);
    registerSlashCommands();
    reapplyAllKnownChannels();

    console.info(`[LocalMessageEditor] Loaded (${overrides.size} persisted edit(s)).`);
})();
