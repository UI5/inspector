'use strict';

const AIChat = require('../../../app/scripts/modules/ui/AIChat.js');

/**
 * Fake {@link AssistantController}. Records event registrations and exposes `fire` to dispatch
 * events.
 * @returns {{listeners: Object, on: Function, fire: Function,
 *           initialize: Function, getUsageInfo: Function,
 *           updateInspectionContext: Function, setUrl: Function,
 *           downloadModel: Function, sendUserMessage: Function,
 *           clearConversation: Function, destroy: Function}}
 */
function createFakeController() {
    const listeners = {};
    return {
        listeners: listeners,
        on: function (event, handler) {
            listeners[event] = listeners[event] || [];
            listeners[event].push(handler);
        },
        fire: function (event, payload) {
            (listeners[event] || []).forEach(function (h) { h(payload); });
        },
        initialize: function () { return Promise.resolve(); },
        getUsageInfo: function () { return Promise.resolve(null); },
        updateInspectionContext: function () {},
        setUrl: function () {},
        setProvider: function () { return Promise.resolve(); },
        downloadModel: function () { return Promise.resolve(); },
        sendUserMessage: function () { return Promise.resolve(); },
        clearConversation: function () { return Promise.resolve(); },
        getProviderCapabilities: function () {
            return { hasDownloadModel: true, hasUsageInfo: true };
        },
        destroy: function () {}
    };
}

/**
 * Fake {@link AssistantTranscript}. Records every call from the view. Captures the
 * `onCopyFailed` callback the view injects, so tests can simulate a clipboard failure that
 * originates inside the transcript.
 * @returns {{calls: Array, appendUserTurn: Function,
 *           appendSystemMessage: Function, beginAssistantTurn: Function,
 *           clear: Function, reset: Function, scrollToBottom: Function,
 *           destroy: Function, onCopyFailed: (Function|null)}}
 */
function createFakeTranscript() {
    const calls = [];
    const streamingHandle = {
        streamChunk: function (chunk) { calls.push({type: 'streamChunk', chunk: chunk}); },
        finalize: function (content) { calls.push({type: 'finalize', content: content}); }
    };
    return {
        calls: calls,
        onCopyFailed: null,
        appendUserTurn: function (c) { calls.push({type: 'appendUserTurn', content: c}); },
        appendSystemMessage: function (m) { calls.push({type: 'appendSystemMessage', message: m}); },
        beginAssistantTurn: function () {
            calls.push({type: 'beginAssistantTurn'});
            return streamingHandle;
        },
        clear: function () { calls.push({type: 'clear'}); },
        reset: function (turns) { calls.push({type: 'reset', turns: turns}); },
        scrollToBottom: function (force) { calls.push({type: 'scrollToBottom', force: force}); },
        destroy: function () { calls.push({type: 'destroy'}); }
    };
}

describe('AIChat', function () {
    const fixtures = document.getElementById('fixtures');
    let aiChat;
    let fakeController;
    let fakeTranscript;
    let fakeSettingsModal;
    let settingsModalCallCount;
    let fakeStorage;
    let fakeProviders;

    beforeEach(function () {
        fixtures.innerHTML = '<div id="ai-chat"></div>';
        fakeController = createFakeController();
        fakeTranscript = createFakeTranscript();
        settingsModalCallCount = 0;
        fakeSettingsModal = null;
        fakeStorage = {
            _data: {},
            get: function (keys) {
                const out = {};
                (keys || []).forEach(function (k) {
                    if (fakeStorage._data[k] !== undefined) { out[k] = fakeStorage._data[k]; }
                });
                return Promise.resolve(out);
            },
            set: function (obj) {
                Object.keys(obj).forEach(function (k) { fakeStorage._data[k] = obj[k]; });
                return Promise.resolve();
            }
        };
        fakeProviders = {
            'gemini-nano': { displayName: 'Gemini Nano', configSchema: [] },
            'openai': { displayName: 'OpenAI', configSchema: [
                { key: 'baseUrl', label: 'Base URL', type: 'text', required: true },
                { key: 'apiKey', label: 'API Key', type: 'password', required: true },
                { key: 'model', label: 'Model', type: 'text', required: true }
            ] }
        };
        aiChat = new AIChat('ai-chat', {
            getAppInfo: function () { return null; },
            controller: fakeController,
            transcriptFactory: function (host, options) {
                if (options && typeof options.onCopyFailed === 'function') {
                    fakeTranscript.onCopyFailed = options.onCopyFailed;
                }
                return fakeTranscript;
            },
            providersRegistry: fakeProviders,
            storage: fakeStorage,
            settingsModalFactory: function (opts) {
                settingsModalCallCount++;
                fakeSettingsModal = {
                    opened: false,
                    closed: false,
                    options: opts,
                    open: function () { this.opened = true; },
                    close: function () { this.closed = true; }
                };
                return fakeSettingsModal;
            }
        });
    });

    afterEach(function () {
        if (aiChat) {
            aiChat = null;
        }
        fakeController = null;
        fakeTranscript = null;
        fixtures.innerHTML = '';
    });

    describe('Constructor & Initialization', function () {
        it('should create instance with container ID', function () {
            aiChat._container.should.exist;
            aiChat._container.id.should.equal('ai-chat');
        });

        it('should render chat interface', function () {
            document.querySelector('.ai-chat-wrapper').should.exist;
        });

        it('should construct the transcript with the messages container as host, so all transcript rendering writes into the DOM the view already laid out', function () {
            // Transcript factory was called with the container. The view drives turns through the fake.
            fakeController.fire('conversation-loaded', [{role: 'user', content: 'hi'}]);
            const resetCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'reset'; });
            resetCalls.length.should.equal(1);
        });
    });

    describe('#_render()', function () {
        it('should render chat wrapper with ARIA attributes', function () {
            const wrapper = document.querySelector('.ai-chat-wrapper');
            wrapper.should.exist;
            wrapper.getAttribute('role').should.equal('region');
            wrapper.getAttribute('aria-label').should.equal('AI Chat');
        });

        it('should render messages container as an empty host node owned by the transcript collaborator, with no view-private welcome HTML', function () {
            const container = document.getElementById('ai-messages-container');
            container.should.exist;
            container.getAttribute('role').should.equal('log');
            (container.querySelector('.ai-welcome-message') === null).should.be.true;
        });

        it('should render input with aria-label', function () {
            const input = document.getElementById('ai-input');
            input.should.exist;
            input.getAttribute('aria-label').should.equal('Message input');
        });

        it('should render send button with aria-label', function () {
            const button = document.getElementById('ai-send-button');
            button.should.exist;
            button.getAttribute('aria-label').should.equal('Send message');
        });

        it('should render dialog with ARIA attributes', function () {
            const dialog = document.getElementById('ai-confirm-dialog');
            dialog.should.exist;
            dialog.getAttribute('role').should.equal('dialog');
            dialog.getAttribute('aria-modal').should.equal('true');
        });
    });

    describe('Sending a message', function () {
        it('should forward a user-typed message to the transcript as a user turn and ask the transcript to begin an assistant turn, so transcript-shaped DOM work stays out of the view', function () {
            const input = document.getElementById('ai-input');
            const sendButton = document.getElementById('ai-send-button');
            input.value = 'How does binding work?';
            input.dispatchEvent(new Event('input'));
            sendButton.click();

            const userTurns = fakeTranscript.calls.filter(function (c) { return c.type === 'appendUserTurn'; });
            const assistantTurns = fakeTranscript.calls.filter(function (c) { return c.type === 'beginAssistantTurn'; });
            userTurns.length.should.equal(1);
            userTurns[0].content.should.equal('How does binding work?');
            assistantTurns.length.should.equal(1);
        });

        it('should forward controller stream chunks to the transcript handle returned by beginAssistantTurn, so the view does not buffer chunks itself', function () {
            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();

            fakeController.fire('stream-chunk', 'partial ');
            fakeController.fire('stream-chunk', 'answer');

            const chunkCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'streamChunk'; });
            chunkCalls.length.should.equal(2);
            chunkCalls[0].chunk.should.equal('partial ');
            chunkCalls[1].chunk.should.equal('answer');
        });

        it('should finalize the transcript streaming handle with the controller\'s full response, so the assistant turn is committed exactly once per stream', function () {
            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();

            fakeController.fire('stream-complete', {content: 'full response'});

            const finalizeCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'finalize'; });
            finalizeCalls.length.should.equal(1);
            finalizeCalls[0].content.should.equal('full response');
        });

        it('should surface a streaming failure in the inline error slot above the input, not as a transcript system message, so the developer sees the error near the action that failed', function () {
            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();

            fakeController.fire('stream-failed', new Error('boom'));

            const systemMessages = fakeTranscript.calls.filter(function (c) { return c.type === 'appendSystemMessage'; });
            systemMessages.length.should.equal(0);

            const slot = document.getElementById('ai-error-slot');
            slot.should.exist;
            slot.hasAttribute('hidden').should.be.false;
            slot.textContent.should.contain('boom');
        });
    });

    describe('Conversation lifecycle', function () {
        it('should ask the transcript to reset to the loaded prior turns when the controller emits conversation-loaded', function () {
            const turns = [
                {role: 'user', content: 'older question'},
                {role: 'assistant', content: 'older answer'}
            ];
            fakeController.fire('conversation-loaded', turns);

            const resetCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'reset'; });
            resetCalls.length.should.equal(1);
            resetCalls[0].turns.should.equal(turns);
        });

        it('should clear the transcript when the controller emits conversation-cleared, without appending any confirmation system message — the empty transcript is the confirmation', function () {
            fakeController.fire('conversation-cleared');

            const clearCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'clear'; });
            const systemCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'appendSystemMessage'; });
            clearCalls.length.should.equal(1);
            systemCalls.length.should.equal(0);
        });

        it('should scroll the transcript to the bottom when the tab is activated, so the developer sees the most recent turn without scrolling manually', function () {
            aiChat.onTabActivated();

            const scrollCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'scrollToBottom'; });
            scrollCalls.length.should.equal(1);
            scrollCalls[0].force.should.be.true;
        });
    });

    describe('Dialog Handling', function () {
        describe('#_showConfirmDialog()', function () {
            it('should display dialog', function () {
                aiChat._showConfirmDialog();
                const dialog = document.getElementById('ai-confirm-dialog');
                dialog.style.display.should.equal('flex');
            });

            it('should store previous focus', function () {
                const input = document.getElementById('ai-input');
                input.focus();
                aiChat._showConfirmDialog();
                aiChat._previousFocus.should.equal(input);
            });

            it('should focus cancel button', function () {
                aiChat._showConfirmDialog();
                const cancelButton = document.getElementById('ai-confirm-cancel');
                document.activeElement.should.equal(cancelButton);
            });
        });

        describe('#_hideConfirmDialog()', function () {
            it('should hide dialog', function () {
                aiChat._showConfirmDialog();
                aiChat._hideConfirmDialog();
                const dialog = document.getElementById('ai-confirm-dialog');
                dialog.style.display.should.equal('none');
            });

            it('should restore previous focus', function () {
                const input = document.getElementById('ai-input');
                input.focus();
                aiChat._showConfirmDialog();
                aiChat._hideConfirmDialog();
                document.activeElement.should.equal(input);
            });
        });
    });

    describe('Event Listeners', function () {
        it('should have send button', function () {
            const button = document.getElementById('ai-send-button');
            button.should.exist;
        });

        it('should enable send button when input has text', function () {
            const input = document.getElementById('ai-input');
            const sendButton = document.getElementById('ai-send-button');

            sendButton.disabled.should.be.true;
            input.value = 'Test message';
            input.dispatchEvent(new Event('input'));
            sendButton.disabled.should.be.false;
        });

        it('should have clear history button', function () {
            const button = document.getElementById('ai-clear-history-button');
            button.should.exist;
        });

        it('should have context clear button', function () {
            const button = document.getElementById('ai-context-clear-button');
            button.should.exist;
        });
    });

    describe('Inspection Context pill', function () {
        it('should show the pill with control type and id when updateContext is called with a control snapshot', function () {
            aiChat.updateContext({
                control: { type: 'sap.m.Button', id: 'okButton' }
            });

            const pill = document.getElementById('ai-context-info');
            pill.style.display.should.not.equal('none');
            pill.querySelector('.context-text').textContent.should.contain('sap.m.Button');
            pill.querySelector('.context-text').textContent.should.contain('okButton');
        });

        it('should hide the pill in response to the inspection-context-cleared event, so the controller is the single source of truth for the hide path', function () {
            aiChat.updateContext({
                control: { type: 'sap.m.Button', id: 'okButton' }
            });
            const pill = document.getElementById('ai-context-info');
            pill.style.display.should.not.equal('none');

            fakeController.fire('inspection-context-cleared');

            pill.style.display.should.equal('none');
        });

        it('should ask the controller to clear Inspection Context when the ✕ button is clicked, without writing to the pill DOM directly — the pill hides via the inspection-context-cleared event round-trip — and without appending any confirmation system message', function () {
            aiChat.updateContext({
                control: { type: 'sap.m.Button', id: 'okButton' }
            });
            const pill = document.getElementById('ai-context-info');

            let calledWith = 'never-called';
            fakeController.updateInspectionContext = function (ctx) {
                calledWith = ctx;
            };

            const clearButton = document.getElementById('ai-context-clear-button');
            clearButton.click();

            (calledWith === null).should.be.true;
            // The handler must not have touched the DOM directly. Since we replaced the
            // controller's updateInspectionContext stub, no event was emitted, so the pill
            // should still be visible from the prior updateContext call.
            pill.style.display.should.not.equal('none');

            // No confirmation system message: the pill hiding is itself the confirmation.
            const systemCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'appendSystemMessage'; });
            systemCalls.length.should.equal(0);
        });

        it('should not hide the pill on the conversation-cleared event — clearing Conversation Memory is orthogonal to Inspection Context', function () {
            aiChat.updateContext({
                control: { type: 'sap.m.Button', id: 'okButton' }
            });
            const pill = document.getElementById('ai-context-info');
            pill.style.display.should.not.equal('none');

            fakeController.fire('conversation-cleared');

            pill.style.display.should.not.equal('none');
        });
    });

    describe('Assistant Capability State routing', function () {
        it('should route an unmapped Assistant Capability State to the unavailable banner instead of silently dropping it, so a future canonical state never disappears from the developer\'s view', function () {
            fakeController.fire('capability-state-changed', {
                status: 'some-new-canonical-state-not-yet-mapped',
                message: 'something happened',
                progress: 0
            });

            const banner = document.getElementById('ai-status-banner');
            banner.className.should.contain('status-unavailable');
            banner.querySelector('.status-text').textContent.should.equal('something happened');
        });

        it('should apply a status-<X> CSS class derived directly from the canonical Assistant Capability State and surface the controller\'s message verbatim, so the view\'s class vocabulary and copy match the controller with no view-private translation', function () {
            // `downloading` is excluded here: its message goes through a percent-format branch
            // (`Downloading: XX%`) that a class-name-only test would either bypass with a
            // fragile `progress: 0` argument or misassert. Its class-name is covered indirectly
            // by the download-button visibility test below, and its progress-format branch has
            // a dedicated test.
            const states = ['ready', 'downloadable', 'session-failed', 'unsupported', 'unavailable'];
            states.forEach(function (status) {
                fakeController.fire('capability-state-changed', {
                    status: status, message: 'message for ' + status, progress: 0
                });

                const banner = document.getElementById('ai-status-banner');
                banner.className.should.equal('ai-status-banner status-' + status);
                banner.querySelector('.status-text').textContent.should.equal('message for ' + status);
            });
        });

        it('should apply status-downloading as the banner CSS class when the Assistant Capability State is downloading, so the view\'s class vocabulary matches the controller', function () {
            fakeController.fire('capability-state-changed', {
                status: 'downloading', message: 'Downloading model', progress: 0
            });

            const banner = document.getElementById('ai-status-banner');
            banner.className.should.equal('ai-status-banner status-downloading');
        });

        it('should show the download button on downloadable/downloading and hide it on every other banner-painting state, so the developer is not invited to re-download a ready model', function () {
            const rows = [
                {status: 'downloadable', hidden: false, disabled: false},
                {status: 'downloading', hidden: false, disabled: true, progress: 0.4},
                {status: 'ready', hidden: true},
                {status: 'session-failed', hidden: true},
                {status: 'unsupported', hidden: true},
                {status: 'unavailable', hidden: true}
            ];
            rows.forEach(function (row) {
                fakeController.fire('capability-state-changed', {
                    status: row.status, message: row.status, progress: row.progress || 0
                });

                const downloadButton = document.getElementById('ai-download-button');
                if (row.hidden) {
                    downloadButton.style.display.should.equal('none');
                } else {
                    downloadButton.style.display.should.not.equal('none');
                    downloadButton.disabled.should.equal(row.disabled);
                }
            });
        });

        it('should surface the progress percent message when the Assistant Capability State is downloading, so download progress is visible in the banner text', function () {
            fakeController.fire('capability-state-changed', {
                status: 'downloading', message: 'Downloading model', progress: 0.42
            });

            const banner = document.getElementById('ai-status-banner');
            banner.querySelector('.status-text').textContent.should.contain('42');
        });

        it('should leave the existing banner untouched when streaming-failed arrives — recovery is offered implicitly via the next sendUserMessage, not via a new banner — per PRD user story 8', function () {
            // Paint a ready banner first. This is the state the assistant should recover to on the next successful send.
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'Gemini Nano is ready', progress: 0
            });
            const bannerBefore = document.getElementById('ai-status-banner');
            const classBefore = bannerBefore.className;
            const textBefore = bannerBefore.querySelector('.status-text').textContent;

            fakeController.fire('capability-state-changed', {
                status: 'streaming-failed', message: 'model crashed', progress: 0
            });

            const bannerAfter = document.getElementById('ai-status-banner');
            bannerAfter.className.should.equal(classBefore);
            bannerAfter.querySelector('.status-text').textContent.should.equal(textBefore);
        });
    });

    describe('Memory indicator', function () {
        it('should not call the memory indicator with usage data when the controller reports no usage info, so a non-ready session does not paint stale numbers', function () {
            let updateArgs = null;
            const orig = aiChat._memoryIndicator.update.bind(aiChat._memoryIndicator);
            aiChat._memoryIndicator.update = function (info) { updateArgs = info; orig(info); };

            // getUsageInfo resolves to null by default in fakeController
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });

            return Promise.resolve().then(function () {
                return Promise.resolve();
            }).then(function () {
                updateArgs.should.not.equal(null);
                updateArgs.hasMessages.should.be.false;
            });
        });

        it('should append a token-usage warning as a system message exactly once when usage crosses the 70% threshold, so the developer is nudged to clear history without being spammed', function () {
            fakeController.getUsageInfo = function () {
                return Promise.resolve({inputUsage: 700, inputQuota: 1000, percentUsed: 75});
            };

            // Send a message first — the counter is gated on there being messages in the
            // transcript. Then fire two ready transitions to prove the warning appends at most once.
            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();
            fakeController.fire('stream-complete', {content: 'a'});

            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });

            return new Promise(function (resolve) { setTimeout(resolve, 20); }).then(function () {
                const warnings = fakeTranscript.calls.filter(function (c) {
                    return c.type === 'appendSystemMessage' && c.message.indexOf('conversation memory') !== -1;
                });
                warnings.length.should.equal(1);
            });
        });
    });

    describe('Empty-conversation gating for token counter and Clear History button', function () {
        const READY = {status: 'ready', message: 'ready', progress: 0};
        const USAGE = {inputUsage: 100, inputQuota: 1000, percentUsed: 10};

        function runScenario(events) {
            events.forEach(function (evt) {
                if (evt.type === 'send') {
                    const input = document.getElementById('ai-input');
                    input.value = evt.text;
                    input.dispatchEvent(new Event('input'));
                    document.getElementById('ai-send-button').click();
                } else if (evt.type === 'stream-complete') {
                    fakeController.fire('stream-complete', {content: evt.content || 'a'});
                } else if (evt.type === 'conversation-loaded') {
                    fakeController.fire('conversation-loaded', evt.turns);
                } else if (evt.type === 'conversation-cleared') {
                    fakeController.fire('conversation-cleared');
                } else if (evt.type === 'capability-state-changed') {
                    fakeController.fire('capability-state-changed', evt.state || READY);
                }
            });
            // Wait 10ms for the usage-info microtask ladder to settle; subsequent `.then` chains
            // need a real tick even though `getUsageInfo` returns an already-resolved promise.
            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                const counter = document.getElementById('ai-token-counter');
                const clearButton = document.getElementById('ai-clear-history-button');
                return {
                    counterHidden: counter.hasAttribute('hidden'),
                    counterText: counter.textContent,
                    clearButtonDisplay: clearButton.style.display
                };
            });
        }

        function rebuild(usageInfo) {
            fixtures.innerHTML = '<div id="ai-chat"></div>';
            fakeController = createFakeController();
            fakeTranscript = createFakeTranscript();
            fakeController.getUsageInfo = function () { return Promise.resolve(usageInfo); };
            aiChat = new AIChat('ai-chat', {
                controller: fakeController,
                transcriptFactory: function () { return fakeTranscript; },
                providersRegistry: fakeProviders,
                storage: fakeStorage
            });
        }

        it('should render the token counter hidden on a fresh load and preserve its role=status / aria-live=polite attributes, so a pristine panel has no pill and the hide gate does not regress screen-reader announcement behaviour', function () {
            const counter = document.getElementById('ai-token-counter');
            counter.hasAttribute('hidden').should.be.true;
            counter.getAttribute('role').should.equal('status');
            counter.getAttribute('aria-live').should.equal('polite');
        });

        it('should reveal the Clear History button synchronously on the first send, so it is available alongside the assistant response rather than only after the reseed', function () {
            const clearButton = document.getElementById('ai-clear-history-button');
            clearButton.style.display.should.equal('none');

            const input = document.getElementById('ai-input');
            input.value = 'first';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();

            clearButton.style.display.should.not.equal('none');
        });

        it('should apply the empty-conversation gate to every terminal-state scenario: keep both widgets hidden when the conversation is empty; reveal them once the conversation is non-empty and usage info has resolved', function () {
            const rows = [
                {usage: null, events: [{type: 'capability-state-changed'}],
                 counterHidden: true, counterText: '', clearButtonDisplay: 'none'},
                {usage: USAGE, events: [{type: 'send', text: 'hi'}, {type: 'stream-complete'}],
                 counterHidden: false, counterContains: '100'},
                {usage: {inputUsage: 200, inputQuota: 1000, percentUsed: 20},
                 events: [
                     {type: 'conversation-loaded', turns: [{role: 'user', content: 'q'}, {role: 'assistant', content: 'a'}]},
                     {type: 'capability-state-changed'}
                 ], counterHidden: false, counterContains: '200'},
                {usage: USAGE, events: [{type: 'conversation-loaded', turns: []}, {type: 'capability-state-changed'}],
                 counterHidden: true, clearButtonDisplay: 'none'}
            ];

            return rows.reduce(function (chain, row) {
                return chain.then(function () {
                    rebuild(row.usage);
                    return runScenario(row.events).then(function (snap) {
                        snap.counterHidden.should.equal(row.counterHidden);
                        if (row.counterText !== undefined) { snap.counterText.should.equal(row.counterText); }
                        if (row.counterContains !== undefined) { snap.counterText.should.contain(row.counterContains); }
                        if (row.clearButtonDisplay !== undefined) { snap.clearButtonDisplay.should.equal(row.clearButtonDisplay); }
                    });
                });
            }, Promise.resolve());
        });

        it('should hide both widgets on conversation-cleared (post-clear reseed ready stays hidden), then reveal them again once a new message is sent, so the panel cycles: pre-clear active → cleared/fresh → post-send active', function () {
            fakeController.getUsageInfo = function () { return Promise.resolve(USAGE); };

            return runScenario([
                {type: 'conversation-loaded', turns: [{role: 'user', content: 'hi'}]},
                {type: 'capability-state-changed'}
            ]).then(function (before) {
                before.counterHidden.should.be.false;
                before.clearButtonDisplay.should.not.equal('none');

                // Post-clear a capability-state ready may still arrive due to reseed; include one
                // to prove the ready path is a no-op for an empty conversation.
                return runScenario([{type: 'conversation-cleared'}, {type: 'capability-state-changed'}]);
            }).then(function (afterClear) {
                afterClear.counterHidden.should.be.true;
                afterClear.counterText.should.equal('');
                afterClear.clearButtonDisplay.should.equal('none');

                return runScenario([
                    {type: 'send', text: 'again'},
                    {type: 'stream-complete', content: 'ok'},
                    {type: 'capability-state-changed'}
                ]);
            }).then(function (afterResend) {
                afterResend.counterHidden.should.be.false;
                afterResend.clearButtonDisplay.should.not.equal('none');
            });
        });

        it('should not flicker the token counter off mid-stream when a usage-info refresh briefly returns null, so the last valid pill stays visible until the next successful update', function () {
            let usageQueue = [USAGE, null];
            fakeController.getUsageInfo = function () { return Promise.resolve(usageQueue.shift()); };

            return runScenario([
                {type: 'send', text: 'q'},
                {type: 'stream-complete'}
            ]).then(function (first) {
                first.counterHidden.should.be.false;
                first.counterText.should.contain('100');
                return runScenario([{type: 'capability-state-changed'}]);
            }).then(function (second) {
                second.counterHidden.should.be.false;
                second.counterText.should.contain('100');
            });
        });
    });

    describe('Inline error slot', function () {
        it('should render an inline error slot inside the input area, hidden by default with role=status and aria-live=polite, so screen readers announce errors non-interruptively when they appear', function () {

            const slot = document.getElementById('ai-error-slot');
            slot.should.exist;
            slot.getAttribute('role').should.equal('status');
            slot.getAttribute('aria-live').should.equal('polite');
            slot.hasAttribute('hidden').should.be.true;
            slot.textContent.should.equal('');
        });

        it('should place the inline error slot between the context-info pill and the input row inside the input area, so errors surface directly above the input that produced them', function () {
            const inputArea = document.querySelector('.ai-input-area');
            const slot = document.getElementById('ai-error-slot');
            const inputWrapper = inputArea.querySelector('.input-wrapper');
            const contextInfo = document.getElementById('ai-context-info');

            slot.parentElement.should.equal(inputArea);
            // Order: context-info first, then error slot, then input-wrapper. Assert with
            // DOCUMENT_POSITION_FOLLOWING (0x04): X.compareDocumentPosition(Y) & FOLLOWING is truthy
            // when Y follows X in document order.
            /* eslint-disable no-bitwise */
            (contextInfo.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).should.not.equal(0);
            (slot.compareDocumentPosition(inputWrapper) & Node.DOCUMENT_POSITION_FOLLOWING).should.not.equal(0);
            /* eslint-enable no-bitwise */
        });

        it('should reveal the inline error slot with a rejected clearConversation error message and never route that failure into the transcript', function () {
            fakeController.clearConversation = function () {
                return Promise.reject(new Error('store locked'));
            };

            aiChat._performClearHistory();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                const slot = document.getElementById('ai-error-slot');
                slot.hasAttribute('hidden').should.be.false;
                slot.textContent.should.contain('store locked');

                const systemCalls = fakeTranscript.calls.filter(function (c) { return c.type === 'appendSystemMessage'; });
                systemCalls.length.should.equal(0);
            });
        });

        it('should reveal the inline error slot when the transcript reports a clipboard-copy failure via the injected onCopyFailed callback, so the failure surfaces at the input area instead of polluting the transcript', function () {
            (typeof fakeTranscript.onCopyFailed).should.equal('function');

            fakeTranscript.onCopyFailed();

            const slot = document.getElementById('ai-error-slot');
            slot.hasAttribute('hidden').should.be.false;
            slot.textContent.should.contain('Failed to copy');
        });

        it('should clear a visible inline error on every keydown regardless of key, so any letter, modifier, navigation key, or Enter dismisses the stale error before the next action', function () {
            const input = document.getElementById('ai-input');
            const slot = document.getElementById('ai-error-slot');

            ['a', 'Control', 'Enter', 'ArrowLeft'].forEach(function (key) {
                fakeController.fire('stream-failed', new Error('boom'));
                slot.hasAttribute('hidden').should.be.false;

                const evt = new Event('keydown');
                evt.key = key;
                input.dispatchEvent(evt);

                slot.hasAttribute('hidden').should.be.true;
                slot.textContent.should.equal('');
            });
        });

        it('should clear a visible inline error when the developer sends a new message, so retrying via Send starts from a clean state', function () {
            fakeController.fire('stream-failed', new Error('boom'));
            const slot = document.getElementById('ai-error-slot');
            slot.hasAttribute('hidden').should.be.false;

            const input = document.getElementById('ai-input');
            input.value = 'retry';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();

            slot.hasAttribute('hidden').should.be.true;
        });

        it('should replace the currently visible inline error message when a new failure arrives, so only the latest status is shown (single-line, no stacking)', function () {
            fakeController.fire('stream-failed', new Error('first'));
            const slot = document.getElementById('ai-error-slot');
            slot.textContent.should.contain('first');

            fakeController.fire('stream-failed', new Error('second'));

            slot.textContent.should.contain('second');
            slot.textContent.should.not.contain('first');
        });
    });

    // Real-modal rendering, dropdown, form and Save behaviour is covered in AISettingsModal.spec.js.
    // The tests below cover the view's wiring to the modal via a fake modal factory.
    describe('Settings modal', function () {
        /* jshint camelcase:false */
        it('should render a gear icon button in the header with an accessible label', function () {
            const gear = document.getElementById('ai-settings-button');
            gear.should.exist;
            gear.getAttribute('aria-label').should.equal('Settings');
        });

        it('should open the settings modal when the gear icon is clicked, passing the registry, the currently-selected provider name, and per-provider config from storage', function () {
            fakeStorage._data.ai_provider_name = 'openai';
            fakeStorage._data.ai_provider_config = { openai: { baseUrl: 'https://x', apiKey: 'k', model: 'm' } };

            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                settingsModalCallCount.should.equal(1);
                fakeSettingsModal.opened.should.be.true;
                fakeSettingsModal.options.providers.should.equal(fakeProviders);
                fakeSettingsModal.options.initialProviderName.should.equal('openai');
                fakeSettingsModal.options.initialConfigByProvider.should.deep.equal({
                    openai: { baseUrl: 'https://x', apiKey: 'k', model: 'm' }
                });
            });
        });

        it('should default the modal\'s initial provider name to gemini-nano when storage is empty', function () {
            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                fakeSettingsModal.options.initialProviderName.should.equal('gemini-nano');
                fakeSettingsModal.options.initialConfigByProvider.should.deep.equal({});
            });
        });

        it('should persist the new provider name and per-provider config to storage on Save', function () {
            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                fakeSettingsModal.options.onSave('openai', { baseUrl: 'https://api', apiKey: 'sk', model: 'gpt-4' });
                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                fakeStorage._data.ai_provider_name.should.equal('openai');
                fakeStorage._data.ai_provider_config.should.deep.equal({
                    openai: { baseUrl: 'https://api', apiKey: 'sk', model: 'gpt-4' }
                });
            });
        });

        it('should merge the saved config into any pre-existing per-provider config so other providers\' credentials survive a save', function () {
            fakeStorage._data.ai_provider_config = { openai: { baseUrl: 'old', apiKey: 'old', model: 'old' } };

            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                fakeSettingsModal.options.onSave('gemini-nano', {});
                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                fakeStorage._data.ai_provider_name.should.equal('gemini-nano');
                fakeStorage._data.ai_provider_config.openai.should.deep.equal({ baseUrl: 'old', apiKey: 'old', model: 'old' });
                fakeStorage._data.ai_provider_config['gemini-nano'].should.deep.equal({});
            });
        });

        it('should call controller.setProvider with the new name and config on Save', function () {
            const calls = [];
            fakeController.setProvider = function (name, config) {
                calls.push({ name: name, config: config });
                return Promise.resolve();
            };

            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                fakeSettingsModal.options.onSave('openai', { baseUrl: 'u', apiKey: 'k', model: 'm' });
                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                calls.length.should.equal(1);
                calls[0].name.should.equal('openai');
                calls[0].config.should.deep.equal({ baseUrl: 'u', apiKey: 'k', model: 'm' });
            });
        });

        it('should not persist or call controller.setProvider when Cancel fires onCancel', function () {
            const providerCalls = [];
            fakeController.setProvider = function () { providerCalls.push(1); return Promise.resolve(); };

            document.getElementById('ai-settings-button').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                fakeSettingsModal.options.onCancel();
                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                providerCalls.length.should.equal(0);
                (fakeStorage._data.ai_provider_name === undefined).should.be.true;
            });
        });
    });

    describe('Per-provider feature detection', function () {
        it('should hide the token counter when the active provider does not implement getUsageInfo, even after messages exist and the counter would otherwise be visible', function () {
            fakeController.getProviderCapabilities = function () {
                return { hasDownloadModel: true, hasUsageInfo: false };
            };
            fakeController.getUsageInfo = function () {
                return Promise.resolve({inputUsage: 100, inputQuota: 1000, percentUsed: 10});
            };

            fixtures.innerHTML = '<div id="ai-chat"></div>';
            aiChat = new AIChat('ai-chat', {
                controller: fakeController,
                transcriptFactory: function () { return fakeTranscript; },
                providersRegistry: fakeProviders,
                storage: fakeStorage
            });

            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();
            fakeController.fire('stream-complete', {content: 'a'});
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                const counter = document.getElementById('ai-token-counter');
                counter.hasAttribute('hidden').should.be.true;
            });
        });

        it('should hide the download button on downloadable/downloading capability states when the active provider does not implement downloadModel, so a provider without a download flow never shows the button', function () {
            fakeController.getProviderCapabilities = function () {
                return { hasDownloadModel: false, hasUsageInfo: false };
            };
            fixtures.innerHTML = '<div id="ai-chat"></div>';
            aiChat = new AIChat('ai-chat', {
                controller: fakeController,
                transcriptFactory: function () { return fakeTranscript; },
                providersRegistry: fakeProviders,
                storage: fakeStorage
            });

            fakeController.fire('capability-state-changed', {
                status: 'downloadable', message: 'x', progress: 0
            });
            document.getElementById('ai-download-button').style.display.should.equal('none');

            fakeController.fire('capability-state-changed', {
                status: 'downloading', message: 'x', progress: 0.4
            });
            document.getElementById('ai-download-button').style.display.should.equal('none');
        });

        it('should re-run feature detection on the next capability-state-changed after a provider swap, so the token counter and download button reflect the new provider\'s capability set immediately', function () {
            // Start with a provider that has both capabilities.
            fakeController.getUsageInfo = function () {
                return Promise.resolve({inputUsage: 100, inputQuota: 1000, percentUsed: 10});
            };

            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();
            fakeController.fire('stream-complete', {content: 'a'});
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'Gemini Nano is ready', progress: 0
            });

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                document.getElementById('ai-token-counter').hasAttribute('hidden').should.be.false;

                // Simulate provider swap: capabilities change, then the new provider re-emits ready.
                fakeController.getProviderCapabilities = function () {
                    return { hasDownloadModel: false, hasUsageInfo: false };
                };
                fakeController.fire('capability-state-changed', {
                    status: 'ready', message: 'OpenAI ready', progress: 0
                });

                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                document.getElementById('ai-token-counter').hasAttribute('hidden').should.be.true;
            });
        });

        it('should hide the token counter after a provider swap that lands on an unavailable state, so switching from a healthy Gemini session to a not-configured OpenAI leaves no stale token pill', function () {
            fakeController.getUsageInfo = function () {
                return Promise.resolve({inputUsage: 100, inputQuota: 1000, percentUsed: 10});
            };

            const input = document.getElementById('ai-input');
            input.value = 'q';
            input.dispatchEvent(new Event('input'));
            document.getElementById('ai-send-button').click();
            fakeController.fire('stream-complete', {content: 'a'});
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                document.getElementById('ai-token-counter').hasAttribute('hidden').should.be.false;

                fakeController.getProviderCapabilities = function () {
                    return { hasDownloadModel: false, hasUsageInfo: false };
                };
                fakeController.fire('capability-state-changed', {
                    status: 'unavailable',
                    reason: 'not-configured',
                    message: 'OpenAI is not configured. Open settings to configure.',
                    progress: 0
                });

                return new Promise(function (resolve) { setTimeout(resolve, 10); });
            }).then(function () {
                document.getElementById('ai-token-counter').hasAttribute('hidden').should.be.true;
            });
        });
    });

    describe('"Not configured" banner action', function () {
        it('should render a settings-link action button in the banner when the capability state includes reason=not-configured, so the user has a one-click path to fix it', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unavailable',
                reason: 'not-configured',
                message: 'OpenAI is not configured. Open settings to configure.',
                progress: 0
            });

            const action = document.getElementById('ai-banner-action');
            action.should.exist;
            action.hidden.should.be.false;
            action.textContent.should.contain('Open settings');
        });

        it('should keep the banner action hidden for a plain unavailable state without reason=not-configured, so unrelated unavailable copy is not overloaded with a settings link', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unavailable', message: 'Local AI cannot run on this device', progress: 0
            });

            const action = document.getElementById('ai-banner-action');
            action.hidden.should.be.true;
        });

        it('should open the settings modal when the not-configured banner action is clicked', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unavailable',
                reason: 'not-configured',
                message: 'OpenAI is not configured. Open settings to configure.',
                progress: 0
            });

            document.getElementById('ai-banner-action').click();

            return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
                settingsModalCallCount.should.equal(1);
                fakeSettingsModal.opened.should.be.true;
            });
        });
    });

    describe('Input disabled for unavailable / unsupported states', function () {
        it('should disable the input and send button while the capability state is unavailable, so the user does not type into a dead chat', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unavailable', message: 'nope', progress: 0
            });
            document.getElementById('ai-input').disabled.should.be.true;
            document.getElementById('ai-send-button').disabled.should.be.true;
        });

        it('should disable the input and send button while the capability state is unsupported', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unsupported', message: 'Browser unsupported', progress: 0
            });
            document.getElementById('ai-input').disabled.should.be.true;
            document.getElementById('ai-send-button').disabled.should.be.true;
        });

        it('should re-enable the input when the capability state transitions to ready', function () {
            fakeController.fire('capability-state-changed', {
                status: 'unavailable', message: 'nope', progress: 0
            });
            fakeController.fire('capability-state-changed', {
                status: 'ready', message: 'ready', progress: 0
            });
            document.getElementById('ai-input').disabled.should.be.false;
        });
    });
});

describe('MemoryIndicator integration', function () {
    const fixtures = document.getElementById('fixtures');
    let aiChat;
    let fakeController;

    beforeEach(function () {
        fixtures.innerHTML = '<div id="ai-chat"></div>';
        fakeController = createFakeController();
        const fakeTranscript = createFakeTranscript();
        aiChat = new AIChat('ai-chat', {
            getAppInfo: function () { return null; },
            controller: fakeController,
            transcriptFactory: function (host, options) {
                if (options && typeof options.onCopyFailed === 'function') {
                    fakeTranscript.onCopyFailed = options.onCopyFailed;
                }
                return fakeTranscript;
            }
        });
    });

    afterEach(function () {
        aiChat = null;
        fakeController = null;
        fixtures.innerHTML = '';
    });

    it('should render the memory indicator host div inside the input footer', function () {
        const host = document.getElementById('ai-memory-indicator');
        host.should.exist;
    });

    it('should call update on the indicator after stream-complete with usage data', function (done) {
        let updateArgs = null;
        const orig = aiChat._memoryIndicator.update.bind(aiChat._memoryIndicator);
        aiChat._memoryIndicator.update = function (info) {
            updateArgs = info;
            orig(info);
        };

        fakeController.getUsageInfo = function () {
            return Promise.resolve({ inputUsage: 1000, inputQuota: 6144, percentUsed: 16 });
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        setTimeout(function () {
            updateArgs.should.exist;
            updateArgs.percentUsed.should.equal(16);
            done();
        }, 50);
    });

    it('should call update with hasMessages false after conversation-cleared', function (done) {
        let updateArgs = null;
        const orig = aiChat._memoryIndicator.update.bind(aiChat._memoryIndicator);
        aiChat._memoryIndicator.update = function (info) {
            updateArgs = info;
            orig(info);
        };

        fakeController.fire('conversation-cleared');

        setTimeout(function () {
            updateArgs.should.exist;
            updateArgs.hasMessages.should.be.false;
            done();
        }, 50);
    });

    it('should re-enable the input and restore its placeholder after conversation-cleared when the input was disabled due to quota exhaustion', function (done) {
        fakeController.getUsageInfo = function () {
            return Promise.resolve({ inputUsage: 6144, inputQuota: 6144, percentUsed: 100 });
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        setTimeout(function () {
            input.disabled.should.be.true;

            fakeController.fire('conversation-cleared');

            setTimeout(function () {
                input.disabled.should.be.false;
                input.placeholder.should.not.contain('full');
                done();
            }, 50);
        }, 50);
    });

    it('should not call memoryIndicator.update after destroy is called while a getUsageInfo promise is in flight', function (done) {
        var resolveFn;
        fakeController.getUsageInfo = function () {
            return new Promise(function (resolve) { resolveFn = resolve; });
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        var updateCalledAfterDestroy = false;
        var indicator = aiChat._memoryIndicator;
        var origUpdate = indicator.update.bind(indicator);
        indicator.update = function (info) {
            updateCalledAfterDestroy = true;
            origUpdate(info);
        };

        aiChat.destroy();
        aiChat = null;

        resolveFn({ inputUsage: 100, inputQuota: 1000, percentUsed: 10 });

        setTimeout(function () {
            updateCalledAfterDestroy.should.be.false;
            done();
        }, 20);
    });

    it('should re-enable the input when percentUsed drops below 100 on a subsequent update with messages present', function (done) {
        var callCount = 0;
        fakeController.getUsageInfo = function () {
            callCount++;
            if (callCount === 1) {
                return Promise.resolve({ inputUsage: 6144, inputQuota: 6144, percentUsed: 100 });
            }
            return Promise.resolve({ inputUsage: 100, inputQuota: 6144, percentUsed: 2 });
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        setTimeout(function () {
            input.disabled.should.be.true;

            fakeController.fire('capability-state-changed', { status: 'ready', message: 'ready', progress: 0 });

            setTimeout(function () {
                input.disabled.should.be.false;
                done();
            }, 50);
        }, 50);
    });

    it('should not re-enable the send button if the input field is empty after clearing a quota-exhausted conversation', function (done) {
        fakeController.getUsageInfo = function () {
            return Promise.resolve({ inputUsage: 6144, inputQuota: 6144, percentUsed: 100 });
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        setTimeout(function () {
            input.disabled.should.be.true;

            input.value = '';
            fakeController.fire('conversation-cleared');

            setTimeout(function () {
                const sendButton = document.getElementById('ai-send-button');
                sendButton.disabled.should.be.true;
                done();
            }, 50);
        }, 50);
    });

    it('should re-enable the input when a null usageInfo response follows a quota-exhausted state, so a transient null does not permanently lock the UI', function (done) {
        var callCount = 0;
        fakeController.getUsageInfo = function () {
            callCount++;
            if (callCount === 1) {
                return Promise.resolve({ inputUsage: 6144, inputQuota: 6144, percentUsed: 100 });
            }
            return Promise.resolve(null);
        };

        const input = document.getElementById('ai-input');
        input.value = 'hi';
        input.dispatchEvent(new Event('input'));
        document.getElementById('ai-send-button').click();
        fakeController.fire('stream-complete', { content: 'response' });

        setTimeout(function () {
            input.disabled.should.be.true;

            fakeController.fire('capability-state-changed', { status: 'ready', message: 'ready', progress: 0 });

            setTimeout(function () {
                input.disabled.should.be.false;
                done();
            }, 50);
        }, 50);
    });
});
