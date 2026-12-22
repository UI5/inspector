(function () {
    'use strict';

    const utils = require('../modules/utils/utils.js');
    const ContextMenu = require('../modules/background/ContextMenu.js');
    const pageAction = require('../modules/background/pageAction.js');

    const contextMenu = new ContextMenu({
        title: 'Inspect UI5 element',
        id: 'context-menu',
        contexts: ['all']
    });

    /**
     * Resolve the tab an action must target. The DevTools panel knows the
     * inspected tab and sends it as message.tabId (inspectedWindow.tabId);
     * using it keeps injection/routing bound to that tab. Only when a caller
     * omits it do we fall back to the current window's active tab (legacy
     * behaviour, kept so callers that never carried a tabId don't break).
     * @param {Object} message
     * @returns {Promise<number>}
     */
    function resolveInspectedTabId(message) {
        if (message && message.tabId !== undefined) {
            return Promise.resolve(message.tabId);
        }
        return chrome.windows.getCurrent().then(function (w) {
            return chrome.tabs.query({ active: true, windowId: w.id }).then(function (tabs) {
                return tabs[0].id;
            });
        });
    }

    /**
     * Persist the UI5 panel visibility state in session storage so it survives
     * service-worker eviction and respawn cycles.
     */
    function setPanelShown(shown) {
        return chrome.storage.session.set({ isUI5PanelShown: shown });
    }

    function getPanelShown() {
        return chrome.storage.session.get('isUI5PanelShown').then(function (result) {
            return result.isUI5PanelShown === true;
        });
    }

    /**
     * This method will be fired when an instance is clicked. The idea is to be overwritten from the instance.
     * @param {Object} info - Information sent when a context menu item is clicked. Check chrome.contextMenus.onClicked.
     * @param {Object} tab - The details of the tab where the click took place.
     */
    contextMenu.onClicked = function (info, tab) {
        // The menu's tab (from chrome.contextMenus.onClicked) is the target.
        // If it is somehow absent, don't dispatch rather than fall back to the
        // active tab, which could be a different tab than the one clicked.
        if (!tab || tab.id === undefined) {
            return;
        }
        utils.sendToAll({
            action: 'do-context-menu-control-select',
            target: contextMenu._rightClickTarget,
            tabId: tab.id,
            // specify the frame in which the user clicked
            frameId: info.frameId
        });
    };

    // Name space for message handler functions.
    var messageHandler = {

        /**
         * Create an icons with hover information inside the address bar.
         * @param {Object} message
         * @param {Object} messageSender
         */
        'on-ui5-detected': function (message, messageSender) {
            var framework = message.framework;

            if (message.isVersionSupported === true) {
                pageAction.create({
                    version: framework.version,
                    framework: framework.name,
                    tabId: messageSender.tab.id
                });

                pageAction.enable();
            }
        },

        /**
         * Handler for UI5 none detection on the current inspected page.
         * @param {Object} message
         */
        'on-ui5-not-detected': function (message) {
            pageAction.disable();
        },

        /**
         * Inject script into the inspected page.
         * @param {Object} message
         */
        'do-script-injection': function (message) {
            // Validate that the caller requested exactly the content script path.
            // The path is hardcoded in executeScript below regardless; this guard
            // rejects the message early if any other file is requested, so the
            // handler cannot be weaponised to inject an arbitrary extension file.
            // message.file is intentionally not forwarded to executeScript.
            if (message.file !== '/scripts/content/main.js') {
                return;
            }
            const frameId = message.frameId;
            // Target the tab the DevTools panel is inspecting (message.tabId ===
            // inspectedWindow.tabId, set by the panel), not whichever tab is
            // active — the active tab can change during the async hop.
            resolveInspectedTabId(message).then(tabId => {
                const target = {
                    tabId: tabId
                };
                // inject the script only into the frame
                // specified in the request from the devTools UI5 panel script;
                // If no frameId specified, the script will be injected into the main frame
                if (frameId !== undefined) {
                    target.frameIds = [message.frameId];
                }
                chrome.scripting.executeScript({
                    target,
                    files: ['/scripts/content/main.js']
                });
            });
        },

        'do-webc-injection': function (message) {
            const frameId = message.frameId;
            resolveInspectedTabId(message).then(tabId => {
                const target = {
                    tabId: tabId
                };
                if (frameId !== undefined) {
                    target.frameIds = [message.frameId];
                }
                // 1. Inject the isolated-world message bridge (mirrors
                //    content/main.js for classic UI5).
                return chrome.scripting.executeScript({
                    target,
                    files: ['/scripts/content/webcMain.js']
                }).then(() => {
                    // 2. Inject the tools API into the page's MAIN world so
                    //    it can see the framework classes / isUI5Element.
                    return chrome.scripting.executeScript({
                        target,
                        files: ['/vendor/WebComponentsToolsAPI.js'],
                        world: 'MAIN'
                    });
                }).then(() => {
                    // 3. Inject the MAIN-world handler script.
                    return chrome.scripting.executeScript({
                        target,
                        files: ['/scripts/injected/webcMain.js'],
                        world: 'MAIN'
                    });
                }).then(() => {
                    chrome.runtime.sendMessage({
                        action: 'on-webc-script-injection',
                        frameId: frameId
                    });
                });
            });
        },

        /**
         * Set the element that was clicked with the right button of the mouse.
         * @param {Object} message
         */
        'on-right-click': function (message) {
            contextMenu.setRightClickTarget(message.target);
        },

        /**
         * Create the button for the context menu, when the user switches to the "UI5" panel.
         * @param {Object} message
         */
        'on-ui5-devtool-show': function (message) {
            setPanelShown(true);
            contextMenu.create();
        },

        /**
         * Delete the button for the context menu, when the user switches away to the "UI5" panel.
         * @param {Object} message
         */
        'on-ui5-devtool-hide': function (message) {
            setPanelShown(false);
            contextMenu.removeAll();
        },

        'do-ping-frames': function (message, messageSender) {
            var frameIds = message.frameIds;
            // Ping the frames of the inspected tab (message.tabId), so frame
            // discovery matches the tab do-script-injection targets.
            var tabId = message.tabId;
            var liveFrameIds = [];
            var pingFrame = function (i) {
                    if (i >= frameIds.length) {
                        // no more frameId to ping
                        // => done with pinging each frame
                        // => send a message [to the devTools UI5 panel]
                        // with the updated list of 'live' frame ids
                        chrome.runtime.sendMessage(messageSender.id, {
                            action: 'on-ping-frames',
                            frameIds: liveFrameIds
                        });
                        return;
                    }

                    var frameId = frameIds[i];
                    // ping the next frame
                    // from the <code>frameIds</code> list
                    utils.sendToAll({
                        action: 'do-ping',
                        tabId: tabId,
                        frameId: frameId
                    }, function (isAlive) {
                        if (isAlive) {
                            liveFrameIds.push(frameId);
                        }
                        pingFrame(i + 1);
                    });
                };

                pingFrame(0);
        }
    };

    // These actions run only for messages from the extension's own contexts
    // (DevTools panel / popup), not from a content script relaying a page event.
    // A content-script sender carries sender.tab; an extension sender does not
    // and matches chrome.runtime.id.
    var PRIVILEGED_ACTIONS = ['do-script-injection', 'do-webc-injection'];

    function isTrustedSender(sender) {
        return !!sender && !sender.tab && sender.id === chrome.runtime.id;
    }

    chrome.runtime.onMessage.addListener(function (request, messageSender, sendResponse) {
        // Skip these actions unless the sender is extension-internal.
        if (request && PRIVILEGED_ACTIONS.indexOf(request.action) !== -1 && !isTrustedSender(messageSender)) {
            return;
        }

        // Resolve incoming messages
        utils.resolveMessage({
            message: request,
            messageSender: messageSender,
            sendResponse: sendResponse,
            actions: messageHandler,
            privilegedActions: PRIVILEGED_ACTIONS,
            isTrustedSender: isTrustedSender
        });

        utils.sendToAll(request);
    });

    chrome.runtime.onInstalled.addListener(() => {
        // Page actions are disabled by default and enabled on select tabs
        chrome.action.disable();
    });

    // ================================================================================
    // Prompt API Integration (Gemini Nano)
    // ================================================================================

    let promptAPISession = null;
    let promptAPIController = null;

    /**
     * Check if Prompt API is supported
     */
    function isPromptAPISupported() {
        return 'LanguageModel' in self;
    }

    /**
     * Initialize Prompt API session
     */
    async function initPromptAPISession(options, signal) {
        const availability = await self.LanguageModel.availability();

        if (availability === 'unavailable') {
            throw new Error('AI Model is not available on this device.');
        }

        const sessionOptions = {
            signal
        };

        if (Array.isArray(options.initialPrompts) && options.initialPrompts.length > 0) {
            sessionOptions.initialPrompts = options.initialPrompts;
        }

        // Add download progress monitoring if callback provided
        if (options.onProgress) {
            sessionOptions.monitor = function(m) {
                m.addEventListener('downloadprogress', (e) => {
                    options.onProgress(e.loaded || 0);
                });
            };
        }

        return await self.LanguageModel.create(sessionOptions);
    }

    /**
     * Handle check availability request
     */
    async function handleCheckAvailability(port) {

        if (!isPromptAPISupported()) {
            port.postMessage({
                type: 'availability',
                status: 'unavailable',
                message: 'Prompt API not supported - LanguageModel not found in self'
            });
            return;
        }

        try {
            const availability = await self.LanguageModel.availability();

            let status;
            let message;
            if (availability === 'available') {
                status = 'ready';
                message = 'Gemini Nano is ready to use';
            } else if (availability === 'downloadable') {
                status = 'needs-download';
                message = 'Gemini Nano needs to be downloaded. See requirements: https://developer.chrome.com/docs/ai/get-started';
            } else if (availability === 'downloading') {
                status = 'downloading';
                message = 'Gemini Nano is currently downloading';
            } else if (availability === 'unavailable') {
                status = 'unavailable';
                message = 'Gemini Nano is not available on this device';
            } else {
                status = 'unavailable';
                message = `Gemini Nano status unknown. Availability returned: "${availability}"`;
            }

            port.postMessage({
                type: 'availability',
                status: status,
                message: message
            });
        } catch (error) {
            console.error('[Background] Error checking availability:', error);
            port.postMessage({
                type: 'availability',
                status: 'error',
                message: `Error: ${error.message}`
            });
        }
    }

    /**
     * Handle download model request
     */
    async function handleDownloadModel(port) {

        if (!isPromptAPISupported()) {
            port.postMessage({
                type: 'error',
                message: 'Prompt API not supported'
            });
            return;
        }

        // Abort any existing operation
        if (promptAPIController) {
            promptAPIController.abort();
        }
        promptAPIController = new AbortController();

        try {
            promptAPISession = await initPromptAPISession({
                onProgress: (progress) => {
                    port.postMessage({
                        type: 'download-progress',
                        progress: progress
                    });
                }
            }, promptAPIController.signal);

            port.postMessage({
                type: 'download-complete'
            });
        } catch (error) {
            console.error('[Background] Error downloading model:', error);
            port.postMessage({
                type: 'error',
                message: error.message
            });
        } finally {
            promptAPIController = null;
        }
    }

    /**
     * Handle create session request
     */
    async function handleCreateSession(data, port) {

        if (!isPromptAPISupported()) {
            port.postMessage({
                type: 'error',
                message: 'Prompt API not supported'
            });
            return;
        }

        try {
            // Create the new session first; only swap out the old one on success.
            // Otherwise a failure here would leave promptAPISession null and every
            // subsequent prompt would return "No active session".
            const newSession = await initPromptAPISession({
                initialPrompts: data && data.initialPrompts
            }, new AbortController().signal);

            if (promptAPISession) {
                promptAPISession.destroy();
            }
            promptAPISession = newSession;

            port.postMessage({
                type: 'session-created'
            });
        } catch (error) {
            console.error('[Background] Error creating session:', error);
            port.postMessage({
                type: 'error',
                message: error.message
            });
        }
    }

    /**
     * Handle streaming prompt request
     */
    async function handlePromptStreaming(data, port) {

        if (!data || typeof data.userMessage !== 'string') {
            port.postMessage({
                type: 'error',
                message: 'Invalid prompt: expected userMessage string'
            });
            return;
        }

        if (!promptAPISession) {
            port.postMessage({
                type: 'error',
                message: 'No active session'
            });
            return;
        }

        // Abort any existing operation
        if (promptAPIController) {
            promptAPIController.abort();
        }
        promptAPIController = new AbortController();

        try {
            const stream = await promptAPISession.promptStreaming(
                data.userMessage,
                { signal: promptAPIController.signal }
            );

            for await (const chunk of stream) {
                if (promptAPIController.signal.aborted) {
                    break;
                }

                port.postMessage({
                    type: 'chunk',
                    content: chunk
                });
            }

            if (!promptAPIController.signal.aborted) {
                port.postMessage({
                    type: 'complete'
                });
            }
        } catch (error) {
            console.error('[Background] Error during streaming:', error);
            port.postMessage({
                type: 'error',
                message: error.message
            });
        } finally {
            promptAPIController = null;
        }
    }

    /**
     * Handle get usage info request
     */
    function handleGetUsageInfo(port) {
        if (!promptAPISession) {
            port.postMessage({
                type: 'usage-info',
                data: null
            });
            return;
        }

        const inputUsage = promptAPISession.inputUsage || 0;
        const inputQuota = promptAPISession.inputQuota || 4096;
        const percentUsed = Math.round((inputUsage / inputQuota) * 100);

        port.postMessage({
            type: 'usage-info',
            data: {
                inputUsage: inputUsage,
                inputQuota: inputQuota,
                percentUsed: percentUsed
            }
        });
    }

    /**
     * Handle destroy session request
     */
    function handleDestroySession(port) {
        if (promptAPISession) {
            promptAPISession.destroy();
            promptAPISession = null;
        }

        if (promptAPIController) {
            promptAPIController.abort();
            promptAPIController = null;
        }

        port.postMessage({
            type: 'session-destroyed'
        });
    }

    // Listen for long-lived connections for Prompt API
    chrome.runtime.onConnect.addListener((port) => {
        if (port.name === 'devtools') {
            port.onDisconnect.addListener(function () {
                utils.sendToAll({ action: 'on-hide-highlight' });
                getPanelShown().then(function (shown) {
                    if (shown) {
                        contextMenu.removeAll();
                        setPanelShown(false);
                    }
                });
            });
            return;
        }

        if (port.name === 'prompt-api') {
            port.onMessage.addListener((message) => {
                switch (message.type) {
                    case 'check-availability':
                        handleCheckAvailability(port);
                        break;
                    case 'download-model':
                        handleDownloadModel(port);
                        break;
                    case 'create-session':
                        handleCreateSession(message.data, port);
                        break;
                    case 'prompt-streaming':
                        handlePromptStreaming(message.data, port);
                        break;
                    case 'get-usage-info':
                        handleGetUsageInfo(port);
                        break;
                    case 'destroy-session':
                        handleDestroySession(port);
                        break;
                }
            });
        }
    });

    // ================================================================================
    // Startup reconciliation (runs on every worker spawn)
    // ================================================================================
    // If the worker was evicted while the UI5 panel was NOT shown (or storage is
    // unset), remove any orphaned context-menu left by a previous worker generation.
    // If storage says the panel IS shown, the menu must remain intact.
    //
    // reconcileContextMenu is exposed on window.__ui5InspectorReconcile so unit
    // tests can seed chrome.storage.session and call it directly, verifying both
    // branches of the conditional independently.  The guard keeps the assignment
    // out of non-browser environments.
    // No guard is needed against an on-ui5-devtool-show message racing this
    // read: the storage.get resolves as a microtask on worker spawn, whereas a
    // show message requires the DevTools page to detect the worker is back,
    // reconnect, and have the user switch to the UI5 panel — multiple IPC hops,
    // all far slower. panel.onShown does not re-fire automatically on respawn,
    // so a panel that was open before eviction leaves storage === true and the
    // menu is correctly preserved.
    function reconcileContextMenu() {
        return getPanelShown().then(function (shown) {
            if (!shown) {
                contextMenu.removeAll();
            }
        });
    }

    if (typeof window !== 'undefined') {
        window.__ui5InspectorReconcile = reconcileContextMenu;
    }

    reconcileContextMenu();

}());
