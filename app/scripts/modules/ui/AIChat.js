'use strict';

const AssistantController = require('../ai/AssistantController.js');
const AssistantTranscript = require('../ai/AssistantTranscript.js');
const ProviderSettingsStore = require('../ai/ProviderSettingsStore.js');
const AIProviderSettings = require('./AIProviderSettings.js');
const { PROVIDERS } = require('../ai/providers/index.js');

/**
 * Thin view over the assistant. Owns the banner, input area, confirm dialog, token counter, and
 * subscription to {@link AssistantController}. Markdown parsing, JSON / code viewers, scroll
 * bookkeeping, the streaming debounce, and clipboard helpers live in {@link AssistantTranscript}.
 *
 * The controller does not know the transcript exists. AIChat forwards transcript-shaped controller
 * events to the transcript and consumes the controller's capability and usage surfaces for its own
 * widgets.
 *
 * @param {string} containerId
 * @param {Object} [options]
 * @param {Function} [options.getAppInfo] - Returns the UI5 metadata snapshot for PromptBuilder.
 * @param {Function} [options.getConsoleErrors] - Returns the recent-console-errors snapshot
 *     captured from the inspected page. Forwarded to the controller so it reaches
 *     {@link PromptBuilder#buildUserPrompt} on each send.
 * @param {Function} [options.clearConsoleErrors] - Clears the recent-console-errors buffer for the
 *     current URL. Called by the controller on Clear Conversation and URL change.
 * @param {AssistantController} [options.controller] - Pre-built controller for tests. Skips storage
 *                                                     loading when provided.
 * @param {ProviderSettingsStore} [options.settingsStore] - Test seam for provider-settings storage.
 * @param {Function} [options.transcriptFactory] - Test seam: `(container, options) => AssistantTranscript`.
 *                                                 Wired with `{ onCopyFailed }` so the transcript
 *                                                 can report clipboard failures back to the view.
 * @constructor
 */
function AIChat(containerId, {
    getAppInfo = null,
    getConsoleErrors = null,
    clearConsoleErrors = null,
    controller = null,
    settingsStore = null,
    transcriptFactory = function (host, options) {
        return new AssistantTranscript(host, options);
    }
} = {}) {
    this._container = document.getElementById(containerId);

    this._getAppInfo = getAppInfo;
    this._getConsoleErrors = getConsoleErrors;
    this._clearConsoleErrors = clearConsoleErrors;
    this._injectedController = controller;
    this._settingsStore = settingsStore || new ProviderSettingsStore();
    this._transcriptFactory = transcriptFactory;

    this._controller = null;
    this._providerName = 'gemini-nano';
    this._providerConfig = {};
    this._currentUrl = null;
    this._isStreaming = false;
    this._streamingHandle = null;
    this._hasShownUsageWarning = false;
    // Both the token counter and Clear History button are hidden while no messages exist.
    this._hasMessages = false;

    this.init();
}

AIChat.prototype.init = function () {
    this._render();
    this._transcript = this._transcriptFactory(document.getElementById('ai-messages-container'), {
        onCopyFailed: () => { this._showError('Failed to copy to clipboard'); }
    });
    this._providerSettings = new AIProviderSettings('ai-settings-host', {
        providers: PROVIDERS,
        onSave: (name, config, options) => { this._applyProviderSettings(name, config, options); },
        onUnlock: (masterPassword) => this._settingsStore.unlock(masterPassword).then((settings) => {
            return this._swapController(settings.providerName, settings.providerConfig);
        })
    });
    this._attachEventListeners();

    if (this._injectedController) {
        this._controller = this._injectedController;
        this._attachControllerListeners();
        this._checkModelAvailability();
        return;
    }

    this._settingsStore.load().then((settings) => {
        this._providerName = settings.providerName;
        this._providerConfig = settings.providerConfig;
        this._controller = this._createController(this._providerName, this._providerConfig);
        this._attachControllerListeners();
        this._checkModelAvailability();
        if (settings.locked) {
            this._providerSettings.openUnlock();
        }
    });
};

/**
 * @private
 */
AIChat.prototype._createController = function (providerName, providerConfig, seed) {
    seed = seed || {};
    return new AssistantController({
        providerName: providerName,
        providerConfig: providerConfig,
        currentUrl: seed.currentUrl !== undefined ? seed.currentUrl : null,
        conversationMemory: seed.conversationMemory || null,
        getAppInfo: this._getAppInfo || function () { return null; },
        getConsoleErrors: this._getConsoleErrors || function () { return []; },
        clearConsoleErrors: this._clearConsoleErrors || function () {}
    });
};

/**
 * The messages container is created here but its contents are owned by {@link AssistantTranscript}.
 * @private
 */
AIChat.prototype._render = function () {
    this._container.innerHTML = `
        <div class="ai-chat-wrapper" role="region" aria-label="AI Chat">
            <div class="ai-status-banner" id="ai-status-banner" role="status" aria-live="polite">
                <div class="status-content">
                    <span class="status-indicator"></span>
                    <span class="status-text">Checking model status...</span>
                </div>
                <button class="download-button" id="ai-download-button" style="display: none;" aria-label="Download AI model">
                    Download Model
                </button>
                <button class="clear-history-button" id="ai-clear-history-button" style="display: none;" aria-label="Clear chat history">
                    Clear History
                </button>
                <button class="ai-settings-button" id="ai-settings-button" aria-label="AI provider settings">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                        <path d="M8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>
                        <path d="M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 0 1-1.255.52l-.292-.16c-1.64-.892-3.433.902-2.54 2.541l.159.292a.873.873 0 0 1-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 0 1 .52 1.255l-.16.292c-.892 1.64.901 3.434 2.541 2.54l.292-.159a.873.873 0 0 1 1.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 0 1 1.255-.52l.292.16c1.64.893 3.434-.902 2.54-2.541l-.159-.292a.873.873 0 0 1 .52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 0 1-.52-1.255l.16-.292c.893-1.64-.902-3.433-2.541-2.54l-.292.159a.873.873 0 0 1-1.255-.52l-.094-.319zm-2.633.283c.246-.835 1.428-.835 1.674 0l.094.319a1.873 1.873 0 0 0 2.693 1.115l.291-.16c.764-.415 1.6.42 1.184 1.185l-.159.292a1.873 1.873 0 0 0 1.116 2.692l.318.094c.835.246.835 1.428 0 1.674l-.319.094a1.873 1.873 0 0 0-1.115 2.693l.16.291c.415.764-.42 1.6-1.185 1.184l-.291-.159a1.873 1.873 0 0 0-2.693 1.116l-.094.318c-.246.835-1.428.835-1.674 0l-.094-.319a1.873 1.873 0 0 0-2.692-1.115l-.292.16c-.764.415-1.6-.42-1.184-1.185l.159-.291A1.873 1.873 0 0 0 1.945 8.93l-.319-.094c-.835-.246-.835-1.428 0-1.674l.319-.094A1.873 1.873 0 0 0 3.06 4.474l-.16-.292c-.415-.764.42-1.6 1.185-1.184l.292.159a1.873 1.873 0 0 0 2.692-1.115l.094-.319z"/>
                    </svg>
                </button>
            </div>

            <div class="ai-messages-wrapper">
                <div class="ai-messages-container" id="ai-messages-container" role="log" aria-live="polite" aria-label="Chat messages"></div>
                <div class="ai-disclaimer">AI-generated content may be incorrect</div>
            </div>

            <div class="ai-input-area">
                <div class="context-info" id="ai-context-info" style="display: none;" role="status" aria-live="polite">
                    <span class="context-icon" aria-hidden="true"></span>
                    <span class="context-text"></span>
                    <button class="context-clear-button" id="ai-context-clear-button" title="Clear context" aria-label="Clear context">×</button>
                </div>
                <div class="ai-error-slot" id="ai-error-slot" role="status" aria-live="polite" hidden></div>
                <div class="input-wrapper">
                    <input
                        type="text"
                        class="ai-input"
                        id="ai-input"
                        placeholder="Ask me anything about UI5..."
                        aria-label="Message input"
                    />
                    <button class="ai-send-button" id="ai-send-button" disabled aria-label="Send message">
                        Send
                    </button>
                    <button class="ai-stop-button" id="ai-stop-button" hidden aria-label="Stop generating">
                        Stop
                    </button>
                </div>
                <div class="input-footer">
                    <span class="token-counter" id="ai-token-counter" role="status" aria-live="polite" hidden></span>
                </div>
            </div>

            <div class="ai-confirm-dialog" id="ai-confirm-dialog" style="display: none;" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
                <div class="confirm-overlay"></div>
                <div class="confirm-content">
                    <div class="confirm-title" id="confirm-dialog-title">Clear Chat History?</div>
                    <div class="confirm-message">This will clear all chat history for this page. This action cannot be undone.</div>
                    <div class="confirm-buttons">
                        <button class="confirm-button confirm-cancel" id="ai-confirm-cancel">Cancel</button>
                        <button class="confirm-button confirm-ok" id="ai-confirm-ok">Clear History</button>
                    </div>
                </div>
            </div>

            <div id="ai-settings-host" class="ai-settings-host"></div>
        </div>
    `;
};

AIChat.prototype._attachEventListeners = function () {
    const input = document.getElementById('ai-input');
    const sendButton = document.getElementById('ai-send-button');
    const stopButton = document.getElementById('ai-stop-button');
    const downloadButton = document.getElementById('ai-download-button');
    const clearHistoryButton = document.getElementById('ai-clear-history-button');
    const contextClearButton = document.getElementById('ai-context-clear-button');
    const settingsButton = document.getElementById('ai-settings-button');

    sendButton.addEventListener('click', () => {
        this._handleSendMessage();
    });

    stopButton.addEventListener('click', () => {
        // Disable immediately so a second click cannot double-abort while the
        // provider tears the stream down.
        stopButton.disabled = true;
        if (this._controller) {
            this._controller.cancelStreaming();
        }
    });

    input.addEventListener('keydown', (e) => {
        this._clearError();
        if (e.key === 'Enter') {
            e.preventDefault();
            this._handleSendMessage();
        }
    });

    input.addEventListener('input', () => {
        this._clearError();
        const hasText = input.value.trim().length > 0;
        const canSend = hasText && !this._isStreaming;
        sendButton.disabled = !canSend;
    });

    downloadButton.addEventListener('click', () => {
        this._handleDownloadModel();
    });

    clearHistoryButton.addEventListener('click', () => {
        this._handleClearHistory();
    });

    contextClearButton.addEventListener('click', () => {
        this._clearContext();
    });

    settingsButton.addEventListener('click', () => {
        this._providerSettings.open(this._providerName, this._providerConfig);
    });

    const confirmOk = document.getElementById('ai-confirm-ok');
    const confirmCancel = document.getElementById('ai-confirm-cancel');
    const confirmDialog = document.getElementById('ai-confirm-dialog');

    confirmOk.addEventListener('click', () => {
        this._hideConfirmDialog();
        this._performClearHistory();
    });

    confirmCancel.addEventListener('click', () => {
        this._hideConfirmDialog();
    });

    confirmDialog.querySelector('.confirm-overlay').addEventListener('click', () => {
        this._hideConfirmDialog();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const dialog = document.getElementById('ai-confirm-dialog');
            if (dialog && dialog.style.display !== 'none') {
                this._hideConfirmDialog();
            }
        }
    });
};

/**
 * Subscribe to controller events and translate them into transcript, banner, and input state
 * updates.
 * @private
 */
AIChat.prototype._attachControllerListeners = function () {
    this._controller.on('capability-state-changed', (state) => {
        this._onCapabilityStateChanged(state);
    });

    this._controller.on('conversation-loaded', (turns) => {
        this._transcript.reset(turns || []);
        if (turns && turns.length > 0) {
            this._hasMessages = true;
            const clearButton = document.getElementById('ai-clear-history-button');
            if (clearButton) {
                clearButton.style.display = 'inline-block';
            }
        }
    });

    this._controller.on('stream-chunk', (chunk) => {
        if (this._streamingHandle) {
            this._streamingHandle.streamChunk(chunk);
        }
    });

    this._controller.on('stream-complete', (payload) => {
        if (this._streamingHandle) {
            this._streamingHandle.finalize(payload.content);
            this._streamingHandle = null;
        }
        this._isStreaming = false;
        this._hasMessages = true;
        this._setStreamingUI(false);
        this._updateTokenCounter();
    });

    this._controller.on('stream-aborted', (payload) => {
        // User hit Stop: keep whatever streamed so far, no error UI.
        if (this._streamingHandle) {
            this._streamingHandle.finalize(payload && payload.content ? payload.content : '');
            this._streamingHandle = null;
        }
        this._isStreaming = false;
        this._hasMessages = true;
        this._setStreamingUI(false);
        this._updateTokenCounter();
    });

    this._controller.on('stream-failed', (err) => {
        // Remove the pending "Thinking" assistant bubble so the busy indicator stops; the error is
        // surfaced in the inline error slot, not the transcript.
        if (this._streamingHandle && typeof this._streamingHandle.discard === 'function') {
            this._streamingHandle.discard();
        }
        this._isStreaming = false;
        this._streamingHandle = null;
        this._setStreamingUI(false);
        this._showError('Error: ' + (err && err.message ? err.message : 'streaming failed'));
    });

    this._controller.on('conversation-cleared', () => {
        this._transcript.clear();
        this._hasShownUsageWarning = false;
        this._hasMessages = false;
        const clearButton = document.getElementById('ai-clear-history-button');
        if (clearButton) {
            clearButton.style.display = 'none';
        }
        this._updateTokenCounter();
    });

    this._controller.on('inspection-context-cleared', () => {
        this._hideContextPill();
    });
};

/**
 * Canonical capability state config. The banner CSS class is `status-<key>` for every key.
 * `skip: true` means no banner update. `showClearButton: true` makes the clear-history button
 * visible. `updateTokens: true` refreshes the token counter. Unknown statuses route to `unavailable`.
 * @private
 */
AIChat._CAPABILITY_CONFIG = {
    'unsupported':      {},
    'unavailable':      {},
    'downloadable':     {},
    'downloading':      {},
    'ready':            { showClearButton: true, updateTokens: true },
    // Keep the prior banner; recovery clears on the next successful send. Error surfaces via `_showError`.
    'streaming-failed': { skip: true }
};

/**
 * React to a capability state change.
 * @private
 * @param {{status: string, message: string, progress: number}} state
 */
AIChat.prototype._onCapabilityStateChanged = function (state) {
    let config = AIChat._CAPABILITY_CONFIG[state.status];
    if (config && config.skip) {
        return;
    }

    let status = state.status;
    if (!config) {
        console.warn('AIChat: unmapped Assistant Capability State "' + status + '"; routing to unavailable banner');
        status = 'unavailable';
        config = AIChat._CAPABILITY_CONFIG.unavailable;
    }

    this._renderCapabilityBanner(status, state);

    if (config.showClearButton) {
        // `ready` is gated on `_hasMessages` so a post-clear reseed does not re-reveal the button.
        const clearButton = document.getElementById('ai-clear-history-button');
        if (clearButton && (status !== 'ready' || this._hasMessages)) {
            clearButton.style.display = 'inline-block';
        }
    }
    if (config.updateTokens) {
        this._updateTokenCounter();
    }
};

/** @private */
AIChat.prototype._checkModelAvailability = function () {
    return this._controller.initialize();
};

/**
 * Handle model download via the controller. The controller emits a canonical state on both success
 * and failure. The view only re-enables the inputs disabled during download.
 * @private
 */
AIChat.prototype._handleDownloadModel = function () {
    const downloadButton = document.getElementById('ai-download-button');
    const input = document.getElementById('ai-input');
    const sendButton = document.getElementById('ai-send-button');

    downloadButton.disabled = true;
    input.disabled = true;
    sendButton.disabled = true;

    this._controller.downloadModel().then(() => {
        input.disabled = false;
        sendButton.disabled = !input.value.trim().length;
    }, () => {
        // Controller already broadcast `unavailable` via `capability-state-changed`. Re-enable inputs for retry.
        downloadButton.disabled = false;
        input.disabled = false;
    });
};

AIChat.prototype._handleSendMessage = function () {
    const input = document.getElementById('ai-input');
    const userMessage = input.value.trim();

    if (!userMessage || this._isStreaming) {
        return;
    }

    this._clearError();

    input.value = '';

    this._transcript.appendUserTurn(userMessage);
    this._hasMessages = true;
    const clearButton = document.getElementById('ai-clear-history-button');
    if (clearButton) {
        clearButton.style.display = 'inline-block';
    }

    this._isStreaming = true;
    this._setStreamingUI(true);
    this._streamingHandle = this._transcript.beginAssistantTurn();

    this._controller.sendUserMessage(userMessage).catch(() => {
        // stream-failed event handler surfaces the error.
    });
};

/**
 * Toggle the input area between idle and streaming. While streaming, Send is hidden/disabled and a
 * Stop button is revealed; leaving streaming reverses it and re-enables Send iff the input has text.
 *
 * @param {boolean} isStreaming
 * @private
 */
AIChat.prototype._setStreamingUI = function (isStreaming) {
    const input = document.getElementById('ai-input');
    const sendButton = document.getElementById('ai-send-button');
    const stopButton = document.getElementById('ai-stop-button');

    if (sendButton) {
        sendButton.hidden = isStreaming;
        sendButton.disabled = isStreaming || !(input && input.value.trim().length > 0);
    }
    if (stopButton) {
        stopButton.hidden = !isStreaming;
        stopButton.disabled = !isStreaming;
    }
};

AIChat.prototype._handleClearHistory = function () {
    this._showConfirmDialog();
};

AIChat.prototype._showConfirmDialog = function () {
    const dialog = document.getElementById('ai-confirm-dialog');
    dialog.style.display = 'flex';

    this._previousFocus = document.activeElement;

    const cancelButton = document.getElementById('ai-confirm-cancel');
    if (cancelButton) {
        cancelButton.focus();
    }
};

AIChat.prototype._hideConfirmDialog = function () {
    const dialog = document.getElementById('ai-confirm-dialog');
    dialog.style.display = 'none';

    if (this._previousFocus) {
        this._previousFocus.focus();
    }
};

AIChat.prototype._performClearHistory = function () {
    this._controller.clearConversation().catch((error) => {
        this._showError('Error clearing history: ' + (error && error.message ? error.message : error));
    });
};

/**
 * Render the status banner. CSS class is `status-<status>`. Download-button visibility is bound
 * to `downloadable` and `downloading`.
 * @private
 * @param {string} status
 * @param {{message: string, progress: number}} state
 */
AIChat.prototype._renderCapabilityBanner = function (status, state) {
    const banner = document.getElementById('ai-status-banner');
    const statusText = banner.querySelector('.status-text');
    const downloadButton = document.getElementById('ai-download-button');

    banner.className = 'ai-status-banner status-' + status;

    let message = state.message || '';
    if (status === 'downloading') {
        const percent = Math.round((state.progress || 0) * 100);
        if (percent > 0) {
            message = 'Downloading: ' + percent + '%';
        }
    }
    statusText.textContent = message;

    if (status === 'downloadable') {
        downloadButton.style.display = 'inline-block';
        downloadButton.disabled = false;
    } else if (status === 'downloading') {
        downloadButton.style.display = 'inline-block';
        downloadButton.disabled = true;
    } else {
        downloadButton.style.display = 'none';
    }
};

AIChat.prototype._updateTokenCounter = function () {
    const counter = document.getElementById('ai-token-counter');
    const input = document.getElementById('ai-input');
    const sendButton = document.getElementById('ai-send-button');

    if (!counter) {
        return;
    }

    if (!this._hasMessages) {
        counter.textContent = '';
        counter.classList.remove('warning', 'warning-critical', 'quota-exhausted');
        counter.hidden = true;
        return;
    }

    this._controller.getUsageInfo().then((usageInfo) => {
        if (usageInfo) {
            counter.textContent = 'Tokens: ' + usageInfo.inputUsage + '/' + usageInfo.inputQuota + ' (' + usageInfo.percentUsed + '%)';

            counter.classList.remove('warning', 'warning-critical', 'quota-exhausted');

            if (usageInfo.percentUsed >= 100) {
                counter.classList.add('quota-exhausted');
                input.disabled = true;
                sendButton.disabled = true;
                input.placeholder = 'Token quota exhausted. Clear history to continue.';
            } else if (usageInfo.percentUsed >= 90) {
                counter.classList.add('warning-critical');
            } else if (usageInfo.percentUsed >= 70) {
                counter.classList.add('warning');
            }

            counter.hidden = false;
            this._checkTokenUsageWarning(usageInfo.percentUsed);
        }
        // Null usage: leave the pill's last valid text and state class in place so it does not
        // flicker off between messages.
    }, () => {
        // Rejected usage: same no-op as null.
    });
};

/**
 * @private
 * @param {number} percentUsed
 */
AIChat.prototype._checkTokenUsageWarning = function (percentUsed) {
    if (percentUsed >= 70 && !this._hasShownUsageWarning) {
        this._hasShownUsageWarning = true;

        const warningMessage = '💡 Your conversation is getting long (' + percentUsed + '% of token limit used). ' +
            'For faster responses and better performance, consider clearing the chat history to start fresh. ' +
            'Click "Clear History" button above.';

        this._transcript.appendSystemMessage(warningMessage);
    }
};

/** @private */
AIChat.prototype._clearContext = function () {
    this._controller.updateInspectionContext(null);
};

/**
 * Hide the Context pill in response to `inspection-context-cleared`. The show path
 * (`updateContext`) writes the pill directly — the controller does not re-emit its data.
 * @private
 */
AIChat.prototype._hideContextPill = function () {
    const contextInfo = document.getElementById('ai-context-info');
    if (contextInfo) {
        contextInfo.style.display = 'none';
    }
};

/**
 * @param {Object} context - `{ control }`. `control.type` and `control.id` are shown in the pill.
 */
AIChat.prototype.updateContext = function (context) {
    this._controller.updateInspectionContext(context);

    const contextInfo = document.getElementById('ai-context-info');
    const contextText = contextInfo.querySelector('.context-text');

    if (context && context.control) {
        contextInfo.style.display = 'flex';
        contextText.textContent = 'Context: ' + (context.control.type || 'Control') + ' (' + (context.control.id || 'no ID') + ')';
    } else {
        contextInfo.style.display = 'none';
    }
};

AIChat.prototype.onTabActivated = function () {
    this._transcript.scrollToBottom(true);
};

/** @param {string} url */
AIChat.prototype.setUrl = function (url) {
    this._currentUrl = url;
    if (this._controller) {
        this._controller.setUrl(url);
    }
};

/**
 * Show a transient error in the inline slot above the input. Replaces any current message.
 * Auto-clears on the next input activity.
 * @private
 * @param {string} message
 */
AIChat.prototype._showError = function (message) {
    const slot = document.getElementById('ai-error-slot');
    if (!slot) {
        return;
    }
    slot.textContent = message;
    slot.hidden = false;
};

/**
 * Empty and hide the inline error slot.
 * @private
 */
AIChat.prototype._clearError = function () {
    const slot = document.getElementById('ai-error-slot');
    if (!slot) {
        return;
    }
    slot.textContent = '';
    slot.hidden = true;
};

/**
 * Persist the new provider selection and hot-swap the controller without a panel reload or losing
 * the conversation. The old controller's in-memory conversation and the current URL are carried into
 * the new controller, and only the capability banner is refreshed — the transcript is NOT reloaded
 * or reset, so the visible chat (including turns not yet persisted to storage) survives the change.
 * @private
 * @param {string} name
 * @param {Object} config
 */
AIChat.prototype._applyProviderSettings = function (name, config, options) {
    this._settingsStore.save(name, config, options).then(() => this._swapController(name, config));
};

/**
 * Hot-swap the controller for already-persisted settings (also used after unlocking the vault).
 * @private
 */
AIChat.prototype._swapController = function (name, config) {
    this._providerName = name;
    this._providerConfig = config;

    const oldController = this._controller;
    const carriedMemory = oldController ? oldController.getConversationMemory() : [];

    this._controller = this._createController(name, config, {
        currentUrl: this._currentUrl,
        conversationMemory: carriedMemory
    });

    this._isStreaming = false;
    this._streamingHandle = null;

    this._attachControllerListeners();
    if (oldController) {
        oldController.destroy();
    }

    // Capability-only refresh: do not reload memory or reset the transcript, so the existing
    // conversation is preserved across the provider/config change.
    return this._controller.refreshCapability();
};

AIChat.prototype.destroy = function () {
    if (this._controller) {
        this._controller.destroy();
    }
    if (this._transcript && typeof this._transcript.destroy === 'function') {
        this._transcript.destroy();
    }
    if (this._providerSettings && typeof this._providerSettings.destroy === 'function') {
        this._providerSettings.destroy();
    }
};

module.exports = AIChat;
