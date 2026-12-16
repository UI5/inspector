'use strict';

const { PROVIDERS } = require('./providers/index.js');
const SecretVault = require('./SecretVault.js');

const STORAGE_KEY = 'aiProviderSettings';
const LEGACY_SECRET_KEY = 'aiProviderSecrets';
const VAULT_KEY = 'aiProviderVault';

/**
 * Which config keys for a provider are secret (must not be persisted to disk). Derived from the
 * registry: any `configSchema` field declared as `type: 'password'`. Unknown providers have no
 * secrets.
 * @param {string} providerName
 * @returns {Array<string>}
 */
function defaultSecretKeys(providerName) {
    const entry = PROVIDERS[providerName];
    if (!entry || !entry.configSchema) {
        return [];
    }
    return entry.configSchema
        .filter((field) => field.type === 'password')
        .map((field) => field.key);
}

/**
 * Persists the user's AI provider selection and configuration, splitting secrets from the rest.
 *
 * Non-secret config (provider name, base URL, model) is written to `chrome.storage.local` so it
 * survives restarts. Secret config (e.g. the API key) is never written anywhere in plain text: it
 * lives only in this instance's memory, so it is gone whenever the DevTools panel is closed or
 * reloaded.
 *
 * Optionally the secret can be persisted encrypted with a master password (see `save`'s
 * `masterPassword` option). Only ciphertext reaches `chrome.storage.local`; on the next panel load
 * `load()` reports `locked: true` until `unlock(masterPassword)` decrypts it back into memory.
 *
 * @param {Object} [options]
 * @param {Object} [options.localStorage] - `chrome.storage.local`-compatible surface (`get`, `set`).
 *                                           Defaults to `chrome.storage.local`.
 * @param {Function} [options.getSecretKeys] - `(providerName) => string[]`. Defaults to deriving
 *                                              password-typed keys from the provider registry.
 * @constructor
 */
function ProviderSettingsStore({ localStorage, getSecretKeys } = {}) {
    if (!localStorage && typeof chrome !== 'undefined' && chrome.storage) {
        localStorage = chrome.storage.local;
    }
    if (!localStorage) {
        throw new Error('ProviderSettingsStore requires a chrome.storage.local surface.');
    }
    this._local = localStorage;
    this._getSecretKeys = getSecretKeys || defaultSecretKeys;
    this._secret = {};

    // Earlier versions kept the plain secret in chrome.storage.session; drop any leftover copy.
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session &&
        typeof chrome.storage.session.remove === 'function') {
        chrome.storage.session.remove(LEGACY_SECRET_KEY, () => this._lastError());
    }
}

/**
 * @private
 * @returns {*|null}
 */
ProviderSettingsStore.prototype._lastError = function () {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
        return chrome.runtime.lastError;
    }
    return null;
};

/**
 * @private
 * @param {Object} surface
 * @param {string} key
 * @returns {Promise<*>}
 */
ProviderSettingsStore.prototype._get = function (surface, key) {
    return new Promise((resolve, reject) => {
        surface.get([key], (result) => {
            const err = this._lastError();
            if (err) {
                reject(err);
                return;
            }
            resolve(result[key]);
        });
    });
};

/**
 * @private
 * @param {Object} surface
 * @param {Object} items
 * @returns {Promise<void>}
 */
ProviderSettingsStore.prototype._set = function (surface, items) {
    return new Promise((resolve, reject) => {
        surface.set(items, () => {
            const err = this._lastError();
            if (err) {
                reject(err);
                return;
            }
            resolve();
        });
    });
};

/**
 * Load the persisted provider settings, merging the in-memory secret back in when present. Returns
 * defaults when nothing is stored. The secret is absent in a fresh instance until it is re-entered
 * or unlocked.
 * @returns {Promise<{providerName: string, providerConfig: Object, locked: boolean}>}
 */
ProviderSettingsStore.prototype.load = function () {
    return Promise.all([
        this._get(this._local, STORAGE_KEY),
        this._get(this._local, VAULT_KEY)
    ]).then(([stored, vault]) => {
        if (stored && stored.providerName) {
            const hasSecret = Object.keys(this._secret).length > 0;
            return {
                providerName: stored.providerName,
                providerConfig: Object.assign({}, stored.providerConfig || {}, this._secret),
                locked: !!vault && !hasSecret
            };
        }
        return { providerName: 'gemini-nano', providerConfig: {}, locked: false };
    });
};

/**
 * Persist a provider selection and its configuration. Password-typed keys are kept in memory only;
 * everything else goes to local storage. When `masterPassword` is given, the secret is
 * also stored encrypted in local storage so it survives restarts; otherwise any stored vault is
 * cleared.
 * @param {string} providerName
 * @param {Object} providerConfig
 * @param {Object} [options]
 * @param {string} [options.masterPassword]
 * @returns {Promise<void>}
 */
ProviderSettingsStore.prototype.save = function (providerName, providerConfig, options) {
    const masterPassword = options && options.masterPassword;
    const config = providerConfig || {};
    const secretKeys = this._getSecretKeys(providerName) || [];

    const secret = {};
    const nonSecret = {};
    Object.keys(config).forEach((key) => {
        if (secretKeys.indexOf(key) !== -1) {
            secret[key] = config[key];
        } else {
            nonSecret[key] = config[key];
        }
    });

    const localItems = {};
    localItems[STORAGE_KEY] = { providerName: providerName, providerConfig: nonSecret };
    const hasSecret = Object.keys(secret).length > 0;
    const vaultPromise = masterPassword && hasSecret ?
        SecretVault.encrypt(secret, masterPassword) : Promise.resolve(null);

    return vaultPromise.then((vault) => {
        localItems[VAULT_KEY] = vault;
        return this._set(this._local, localItems);
    }).then(() => {
        this._secret = secret;
    });
};

/**
 * Decrypt the persisted vault and restore the secret into memory.
 * @param {string} masterPassword
 * @returns {Promise<{providerName: string, providerConfig: Object, locked: boolean}>} The merged
 *   settings. Rejects with `Incorrect master password` when decryption fails.
 */
ProviderSettingsStore.prototype.unlock = function (masterPassword) {
    return this._get(this._local, VAULT_KEY).then((vault) => {
        if (!vault) {
            return this.load();
        }
        return SecretVault.decrypt(vault, masterPassword).then((secret) => {
            this._secret = secret;
            return this.load();
        });
    });
};

module.exports = ProviderSettingsStore;
