'use strict';

describe('content/detectUI5.js', function () {
    const sent = [];
    let savedRuntime;

    function fire(detail) {
        document.dispatchEvent(new CustomEvent('detect-ui5-content', { detail: detail }));
    }

    // In Chrome, each read of event.detail from the content script world returns a new copy.
    function fireWithChangingDetail(first, next) {
        const event = new CustomEvent('detect-ui5-content');
        let reads = 0;
        Object.defineProperty(event, 'detail', {
            get: function () {
                reads++;
                return reads === 1 ? first : next;
            }
        });
        document.dispatchEvent(event);
    }

    before(function () {
        savedRuntime = window.chrome.runtime;
        window.chrome.runtime = {
            getURL: function (path) { return 'about:blank#' + path; },
            sendMessage: function (message) { sent.push(message); },
            onMessage: { addListener: function () {} }
        };
        require('../../../app/scripts/content/detectUI5.js');
    });

    after(function () {
        window.chrome.runtime = savedRuntime;
    });

    beforeEach(function () {
        sent.length = 0;
    });

    it('should forward detection results', function () {
        fire({ action: 'on-ui5-detected', framework: { name: 'SAPUI5', version: '1.120.0' } });
        fire({ action: 'on-ui5-not-detected' });

        sent.map(function (message) { return message.action; }).should.deep.equal(['on-ui5-detected', 'on-ui5-not-detected']);
    });

    it('should not forward other actions', function () {
        fire({ action: 'do-control-property-change' });
        fire({ action: 'on-ui5-devtool-show' });
        fire(null);

        sent.length.should.equal(0);
    });

    it('should forward the same detail it checked', function () {
        fireWithChangingDetail({ action: 'on-ui5-detected' }, { action: 'do-control-property-change' });

        sent.length.should.equal(1);
        sent[0].action.should.equal('on-ui5-detected');
    });
});
