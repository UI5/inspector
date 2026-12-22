(function () {
    'use strict';
    var utils = require('../modules/utils/utils.js');
    var port = utils.getPort();

    var script = document.createElement('script');
    script.src = chrome.runtime.getURL('/scripts/injected/detectWebComponents.js');
    document.head.appendChild(script);

    script.onload = function () {
        script.parentNode.removeChild(script);
    };

    // Listen for detection requests from the panel and forward to the
    // injected detector.
    port.onMessage(function (message) {
        if (message.action === 'do-webc-detection') {
            document.dispatchEvent(new CustomEvent('do-webc-detection-injected'));
        }
    });

    // Forward the detection result from the injected detector to the background.
    // Note: the guard pattern here (read detail once, check action, forward the
    // cached reference) mirrors utils.getRelayableDetail used in main.js and
    // webcMain.js for the general relay channel. It is not shared because this
    // script has its own narrow allowlist (on-webc-detected / on-webc-not-detected)
    // that is separate from the PAGE_RELAY_ACTIONS list in utils.js.
    // See detectUI5.js for the equivalent guard on the UI5 detection channel.
    document.addEventListener('detect-webc-content', function (event) {
        var detail = event.detail;
        var action = detail && detail.action;
        if (action !== 'on-webc-detected' && action !== 'on-webc-not-detected') {
            return;
        }
        port.postMessage(detail);
    }, false);
}());
