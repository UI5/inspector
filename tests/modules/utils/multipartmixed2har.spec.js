'use strict';

const multipartmixed2har = require('../../../app/scripts/modules/utils/multipartmixed2har.js');

function createEntry(requestText, responseText) {
    return {
        request: {
            postData: {
                mimeType: 'multipart/mixed; boundary=batch_1',
                text: requestText
            }
        },
        response: {
            headers: [{name: 'Content-Type', value: 'multipart/mixed; boundary=batchresponse_1'}]
        },
        getContent: function (callback) {
            callback(responseText);
        }
    };
}

function nestedResponse(levels) {
    let body = 'HTTP/1.1 200 OK\n';
    for (let i = levels; i > 0; i--) {
        const boundary = 'b' + i + '_';
        body = 'Content-Type: multipart/mixed; boundary=' + boundary + '\n--' + boundary + '\n' + body + '\n--' + boundary + '--';
    }
    return '--batchresponse_1\n' + body + '\n--batchresponse_1--';
}

function nestedRequest(levels) {
    let body = 'GET Products HTTP/1.1\n';
    for (let i = levels; i > 0; i--) {
        const boundary = 'changeset_' + i + '_';
        body = 'Content-Type: multipart/mixed; boundary=' + boundary + '\n--' + boundary + '\n' + body + '\n--' + boundary + '--';
    }
    return '--batch_1\n' + body + '\n--batch_1--';
}

function changesetDepth(part) {
    let depth = 0;
    while (part && part.children) {
        depth++;
        part = part.children[0];
    }
    return depth;
}

describe('multipartmixed2har', function () {
    describe('extractMultipartEntry', function () {
        it('should keep a malformed sap-messages header as a string', function () {
            const entry = createEntry(
                '--batch_1\nGET Products HTTP/1.1\n\n--batch_1--',
                '--batchresponse_1\nHTTP/1.1 200 OK\nsap-messages: {not json\n\n--batchresponse_1--'
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                childEntries[0].response.headers['sap-messages'].should.equal('{not json');
            });
        });

        it('should keep a malformed sap-messages request header as a string', function () {
            const entry = createEntry(
                '--batch_1\nGET Products HTTP/1.1\nsap-messages: [oops\n\n--batch_1--',
                '--batchresponse_1\nHTTP/1.1 200 OK\n\n--batchresponse_1--'
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                childEntries[0].request.headers['sap-messages'].should.equal('[oops');
            });
        });

        it('should not fail on a sap-messages header line without a value', function () {
            const entry = createEntry(
                '--batch_1\nGET Products HTTP/1.1\n\n--batch_1--',
                '--batchresponse_1\nHTTP/1.1 200 OK\nsap-messages\n\n--batchresponse_1--'
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                // Status must still parse (no crash) and the value must be a safe string,
                // not undefined — a downstream caller could call .trim() on it.
                childEntries[0].response.status.should.equal(200);
                childEntries[0].response.headers['sap-messages'].should.equal('');
            });
        });

        it('should still parse a valid sap-messages header', function () {
            const entry = createEntry(
                '--batch_1\nGET Products HTTP/1.1\n\n--batch_1--',
                '--batchresponse_1\nHTTP/1.1 200 OK\nsap-messages: {"code":"1"}\n\n--batchresponse_1--'
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                childEntries[0].response.headers['sap-messages'].should.deep.equal({code: '1'});
            });
        });

        it('should limit how deep nested multipart response parts are expanded', function () {
            const entry = createEntry(
                '--batch_1\nGET Products HTTP/1.1\n\n--batch_1--',
                nestedResponse(50)
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                changesetDepth(childEntries[0].response).should.equal(multipartmixed2har.MAX_NESTING_DEPTH);
            });
        });

        it('should limit how deep nested multipart request parts are expanded', function () {
            const entry = createEntry(
                nestedRequest(50),
                '--batchresponse_1\nHTTP/1.1 200 OK\n\n--batchresponse_1--'
            );

            return multipartmixed2har.extractMultipartEntry(entry).then(function (childEntries) {
                // changesetDepth measures from children[0].request, which is already one
                // level inside the top-level changeset node — hence +1 to reach the same
                // effective depth that MAX_NESTING_DEPTH counts from the outer entry.
                (1 + changesetDepth(childEntries[0].children[0].request)).should.equal(multipartmixed2har.MAX_NESTING_DEPTH);
            });
        });
    });
});
