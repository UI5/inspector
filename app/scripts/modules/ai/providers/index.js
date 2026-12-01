'use strict';

const GeminiNanoProvider = require('../GeminiNanoProvider.js');
const OpenAIProvider = require('../OpenAIProvider.js');

/**
 * Static registry of AI providers available to the assistant. Keys are provider names persisted in
 * storage and passed to {@link createProvider}. Values describe:
 *
 * - `displayName` — user-facing label shown in the settings modal.
 * - `ProviderClass` — constructor invoked as `new ProviderClass(config)`.
 * - `configSchema` — list of `{key, label, type, required, placeholder, hint}` descriptors the
 *   settings modal uses to render its form. `placeholder` seeds the empty-input hint text and `hint`
 *   renders as a small helper line under the field. Empty for providers with no user-facing
 *   configuration.
 */
const PROVIDERS = {
    'gemini-nano': {
        displayName: 'Gemini Nano (on-device)',
        ProviderClass: GeminiNanoProvider,
        configSchema: []
    },
    'openai': {
        displayName: 'OpenAI-compatible',
        ProviderClass: OpenAIProvider,
        configSchema: [
            {
                key: 'baseUrl',
                label: 'Base URL',
                type: 'text',
                required: true,
                placeholder: 'https://api.openai.com/v1',
                hint: 'No trailing slash; "/chat/completions" is appended automatically. Some gateways need a product prefix, e.g. https://<host>/openai/v1.'
            },
            {
                key: 'apiKey',
                label: 'API Key',
                type: 'password',
                required: true,
                placeholder: ''
            },
            {
                key: 'model',
                label: 'Model',
                type: 'text',
                required: true,
                placeholder: 'gpt-4.1',
                hint: 'Model name following the structure model-number (e.g. gpt-4.1). Must expose the OpenAI /chat/completions path.'
            }
        ]
    }
};

/**
 * Construct a provider instance registered under `name`, passing `config` to its constructor.
 * Throws if the name is not registered.
 *
 * @param {string} name
 * @param {Object} [config]
 * @returns {Object}
 */
function createProvider(name, config) {
    const entry = PROVIDERS[name];
    if (!entry) {
        throw new Error('Unknown provider: ' + name);
    }
    return new entry.ProviderClass(config || {});
}

module.exports = {
    PROVIDERS: PROVIDERS,
    createProvider: createProvider
};
