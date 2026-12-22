(function () {
    'use strict';

    var utils = require('../modules/utils/utils.js');

    // Create a port with background page for continuous message communication
    var port = utils.getPort();

    // Inject a script file in the current page
    var script = document.createElement('script');
    script.src = chrome.runtime.getURL('/scripts/injected/detectUI5.js');
    document.head.appendChild(script);

    /**
     * Delete the injected file, when it is loaded.
     */
    script.onload = function () {
        script.parentNode.removeChild(script);
    };

    // Listen for messages from the background page
    port.onMessage(function (message) {
        // Resolve incoming messages
        if (message.action === 'do-ui5-detection') {
            document.dispatchEvent(new Event('do-ui5-detection-injected'));
        }
    });

    /**
     *  Listens for messages from the injected script.
     *
     * Note: the guard pattern here (read detail once, check action, forward the
     * cached reference) mirrors utils.getRelayableDetail used in main.js and
     * webcMain.js for the general relay channel. It is not shared because this
     * script has its own narrow allowlist (on-ui5-detected / on-ui5-not-detected)
     * that is separate from the PAGE_RELAY_ACTIONS list in utils.js.
     * See detectWebComponents.js for the equivalent guard on the webc channel.
     */
    document.addEventListener('detect-ui5-content', function sendEvent(detectEvent) {
        var detail = detectEvent.detail;
        var action = detail && detail.action;
        if (action !== 'on-ui5-detected' && action !== 'on-ui5-not-detected') {
            return;
        }
        // Send the received event detail object to background page
        port.postMessage(detail);

    }, false);
}());
