'use strict';

const ProviderSettingsStore = require('../../../app/scripts/modules/ai/ProviderSettingsStore.js');

function createFakeStorage() {
    const data = {};
    const storage = {
        get: function (keys, callback) {
            const result = {};
            keys.forEach(function (key) {
                if (Object.prototype.hasOwnProperty.call(data, key)) {
                    result[key] = data[key];
                }
            });
            callback(result);
        },
        set: function (items, callback) {
            Object.keys(items).forEach(function (key) {
                data[key] = items[key];
            });
            callback();
        }
    };
    return { storage: storage, data: data };
}

// apiKey is the secret for 'openai'; nothing is secret for other providers.
function fakeSecretKeys(providerName) {
    return providerName === 'openai' ? ['apiKey'] : [];
}

function createStore() {
    const local = createFakeStorage();
    const store = new ProviderSettingsStore({ localStorage: local.storage, getSecretKeys: fakeSecretKeys });
    // A fresh instance over the same disk storage simulates reopening DevTools.
    const reopen = function () {
        return new ProviderSettingsStore({ localStorage: local.storage, getSecretKeys: fakeSecretKeys });
    };
    return { store: store, local: local, reopen: reopen };
}

describe('ProviderSettingsStore', function () {
    describe('constructor', function () {
        it('should throw when no storage surfaces are available', function () {
            const originalChrome = window.chrome;
            window.chrome = undefined;
            try {
                (function () { new ProviderSettingsStore(); }).should.throw(/storage/);
            } finally {
                window.chrome = originalChrome;
            }
        });
    });

    describe('#load()', function () {
        it('should return gemini-nano defaults when nothing is stored', function () {
            const { store } = createStore();
            return store.load().then(function (settings) {
                settings.providerName.should.equal('gemini-nano');
                settings.providerConfig.should.deep.equal({});
            });
        });

        it('should return the stored providerName with the secret merged back in', function () {
            const { store } = createStore();
            return store.save('openai', { baseUrl: 'http://localhost:1234', apiKey: 'k', model: 'm' })
                .then(function () { return store.load(); })
                .then(function (settings) {
                    settings.providerName.should.equal('openai');
                    settings.providerConfig.should.deep.equal({ baseUrl: 'http://localhost:1234', apiKey: 'k', model: 'm' });
                });
        });

        it('should return an empty providerConfig when stored entry has no providerConfig field', function () {
            const { store, local } = createStore();
            local.data.aiProviderSettings = { providerName: 'openai' };
            return store.load().then(function (settings) {
                settings.providerName.should.equal('openai');
                settings.providerConfig.should.deep.equal({});
            });
        });

        it('should omit the secret in a fresh instance (DevTools reopened)', function () {
            const { store, reopen } = createStore();
            return store.save('openai', { baseUrl: 'http://x', apiKey: 'secret', model: 'm' })
                .then(function () {
                    return reopen().load();
                })
                .then(function (settings) {
                    settings.providerName.should.equal('openai');
                    settings.providerConfig.should.deep.equal({ baseUrl: 'http://x', model: 'm' });
                    (settings.providerConfig.apiKey === undefined).should.be.true;
                });
        });
    });

    describe('#save()', function () {
        it('should write non-secret config to local storage and keep the secret out of it', function () {
            const { store, local } = createStore();
            return store.save('openai', { baseUrl: 'http://x', apiKey: 'secret', model: 'gpt-4o' })
                .then(function () {
                    local.data.aiProviderSettings.providerName.should.equal('openai');
                    local.data.aiProviderSettings.providerConfig.should.deep.equal({ baseUrl: 'http://x', model: 'gpt-4o' });
                    (local.data.aiProviderSettings.providerConfig.apiKey === undefined).should.be.true;
                });
        });

        it('should keep the secret in memory only (never in storage)', function () {
            const { store, local } = createStore();
            return store.save('openai', { baseUrl: 'http://x', apiKey: 'secret', model: 'gpt-4o' })
                .then(function () {
                    JSON.stringify(local.data).should.not.contain('secret');
                    return store.load();
                })
                .then(function (settings) {
                    settings.providerConfig.apiKey.should.equal('secret');
                });
        });

        it('should treat a missing config argument as an empty object', function () {
            const { store, local } = createStore();
            return store.save('gemini-nano').then(function () {
                local.data.aiProviderSettings.providerConfig.should.deep.equal({});
            });
        });

        it('should overwrite a previously saved value', function () {
            const { store } = createStore();
            return store.save('openai', { model: 'first', apiKey: 'k1' })
                .then(function () { return store.save('openai', { model: 'second', apiKey: 'k2' }); })
                .then(function () { return store.load(); })
                .then(function (settings) {
                    settings.providerConfig.model.should.equal('second');
                    settings.providerConfig.apiKey.should.equal('k2');
                });
        });
    });

    describe('encrypted persistence', function () {
        const config = { baseUrl: 'http://x', apiKey: 'sk-secret', model: 'm' };

        it('should store only ciphertext on disk and report locked after reopening', function () {
            const { store, local, reopen } = createStore();
            return store.save('openai', config, { masterPassword: 'pw' })
                .then(function () {
                    JSON.stringify(local.data).should.not.contain('sk-secret');
                    local.data.aiProviderVault.data.should.be.a('string');
                    return reopen().load();
                })
                .then(function (settings) {
                    settings.locked.should.be.true;
                    (settings.providerConfig.apiKey === undefined).should.be.true;
                });
        });

        it('should restore the secret with the right master password', function () {
            const { store, reopen } = createStore();
            return store.save('openai', config, { masterPassword: 'pw' })
                .then(function () {
                    return reopen().unlock('pw');
                })
                .then(function (settings) {
                    settings.locked.should.be.false;
                    settings.providerConfig.apiKey.should.equal('sk-secret');
                });
        });

        it('should reject a wrong master password and stay locked', function () {
            const { store, reopen } = createStore();
            const reopened = reopen();
            return store.save('openai', config, { masterPassword: 'pw' })
                .then(function () {
                    return reopened.unlock('nope');
                })
                .then(function () { throw new Error('should have rejected'); }, function (err) {
                    err.message.should.equal('Incorrect master password');
                    return reopened.load();
                })
                .then(function (settings) { settings.locked.should.be.true; });
        });

        it('should clear the vault when saved without a master password', function () {
            const { store, local } = createStore();
            return store.save('openai', config, { masterPassword: 'pw' })
                .then(function () { return store.save('openai', config); })
                .then(function () { (local.data.aiProviderVault === null).should.be.true; });
        });
    });
});
