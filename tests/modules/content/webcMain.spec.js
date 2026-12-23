'use strict';

describe('content/webcMain.js', function () {
    const sent = [];
    let savedRuntime;

    // In Chrome, each read of event.detail from the content script world returns a new copy.
    function fireWithChangingDetail(first, next) {
        const event = new CustomEvent('ui5-communication-with-content-script');
        let reads = 0;
        Object.defineProperty(event, 'detail', {
            get: function () {
                reads++;
                return reads <= 2 ? first : next;
            }
        });
        document.dispatchEvent(event);
    }

    before(function () {
        savedRuntime = window.chrome.runtime;
        window.chrome.runtime = {
            sendMessage: function (message) { sent.push(message); },
            onMessage: { addListener: function () {} }
        };
        require('../../../app/scripts/content/webcMain.js');
    });

    after(function () {
        window.chrome.runtime = savedRuntime;
    });

    beforeEach(function () {
        sent.length = 0;
    });

    it('should relay allowlisted actions only', function () {
        document.dispatchEvent(new CustomEvent('ui5-communication-with-content-script', { detail: { action: 'on-control-select' } }));
        document.dispatchEvent(new CustomEvent('ui5-communication-with-content-script', { detail: { action: 'do-control-property-change' } }));

        sent.map(function (message) { return message.action; }).should.deep.equal(['on-control-select']);
    });

    it('should relay the same detail it checked', function () {
        const checked = { action: 'on-control-select' };
        fireWithChangingDetail(checked, { action: 'do-control-property-change' });

        sent.length.should.equal(1);
        sent[0].should.equal(checked);
    });
});
