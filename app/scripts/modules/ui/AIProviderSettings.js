'use strict';

/**
 * Modal UI for selecting and configuring the AI provider.
 *
 * Renders a hidden overlay into an existing host element. Call `open(name, config)` to show it
 * pre-filled with the current selection; `onSave(name, config)` is invoked when the user
 * confirms.
 *
 * Form fields are generated dynamically from each provider's `configSchema`. An empty `configSchema`
 * (Gemini Nano) renders no fields beyond the picker itself.
 *
 * @param {string} hostId - ID of the container element inside `.ai-chat-wrapper`.
 * @param {Object} options
 * @param {Object} options.providers - The `PROVIDERS` map from `providers/index.js`.
 * @param {Function} options.onSave - `(providerName, providerConfig, {masterPassword}) => void` called
 *   on Save. `masterPassword` is set only when the user chose to remember secrets encrypted.
 * @param {Function} [options.onUnlock] - `(masterPassword) => Promise` called in unlock mode; a
 *   rejection is shown inline and keeps the dialog open.
 * @constructor
 */
function AIProviderSettings(hostId, { providers = {}, onSave = function () {}, onUnlock = function () { return Promise.resolve(); } } = {}) {
    this._host = document.getElementById(hostId);
    this._providers = providers;
    this._onSave = onSave;
    this._onUnlock = onUnlock;
    this._unlockMode = false;
    this._currentName = null;
    this._currentConfig = {};
    this._previousFocus = null;
    this._onEscape = null;
    this._render();
    this._attachListeners();
}

AIProviderSettings.prototype._render = function () {
    this._host.innerHTML = `
        <div class="ai-settings-dialog" id="ai-settings-dialog" style="display: none;" role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title">
            <div class="settings-overlay"></div>
            <div class="settings-content">
                <div class="settings-title" id="settings-dialog-title">AI Provider Settings</div>
                <div class="settings-body">
                    <div class="settings-field">
                        <label class="settings-label" for="ai-provider-select">Provider</label>
                        <select class="settings-select" id="ai-provider-select" aria-label="Select AI provider"></select>
                    </div>
                    <div id="ai-provider-fields"></div>
                    <div id="ai-remember-section" hidden>
                        <div class="settings-field">
                            <label class="settings-label">
                                <input type="checkbox" id="ai-remember-checkbox" />
                                Remember API key (encrypted with a master password)
                            </label>
                        </div>
                        <div class="settings-field" id="ai-master-field" hidden>
                            <label class="settings-label" for="ai-master-password">Master password</label>
                            <div class="settings-password-row">
                                <input type="password" class="settings-input" id="ai-master-password" autocomplete="off" aria-label="Master password" />
                                <button type="button" class="settings-eye" id="ai-master-eye" aria-label="Show master password" aria-pressed="false">&#128065;</button>
                            </div>
                        </div>
                        <div class="settings-field" id="ai-master-confirm-field" hidden>
                            <label class="settings-label" for="ai-master-password-confirm">Repeat master password</label>
                            <input type="password" class="settings-input" id="ai-master-password-confirm" autocomplete="off" aria-label="Repeat master password" />
                            <small class="settings-hint" id="ai-master-hint">Not recoverable. You will need it each time DevTools is opened.</small>
                        </div>
                    </div>
                    <div class="settings-hint" id="ai-settings-error" role="alert" hidden></div>
                </div>
                <div class="settings-buttons">
                    <button class="settings-button settings-cancel" id="ai-settings-cancel">Cancel</button>
                    <button class="settings-button settings-save" id="ai-settings-save">Save</button>
                </div>
            </div>
        </div>
    `;
    this._dialog = this._host.querySelector('.ai-settings-dialog');
    this._select = this._host.querySelector('#ai-provider-select');
    this._fieldsContainer = this._host.querySelector('#ai-provider-fields');
    this._saveBtn = this._host.querySelector('#ai-settings-save');
    this._cancelBtn = this._host.querySelector('#ai-settings-cancel');
    this._titleEl = this._host.querySelector('#settings-dialog-title');
    this._providerField = this._select.parentNode;
    this._rememberSection = this._host.querySelector('#ai-remember-section');
    this._rememberCheckbox = this._host.querySelector('#ai-remember-checkbox');
    this._masterField = this._host.querySelector('#ai-master-field');
    this._masterInput = this._host.querySelector('#ai-master-password');
    this._masterEye = this._host.querySelector('#ai-master-eye');
    this._confirmField = this._host.querySelector('#ai-master-confirm-field');
    this._confirmInput = this._host.querySelector('#ai-master-password-confirm');
    this._errorEl = this._host.querySelector('#ai-settings-error');

    this._populateProviderSelect();
};

AIProviderSettings.prototype._populateProviderSelect = function () {
    this._select.innerHTML = '';
    Object.keys(this._providers).forEach((key) => {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = this._providers[key].displayName;
        this._select.appendChild(option);
    });
};

/**
 * @private
 * @param {string} providerName
 * @param {Object} [prefill] - Current config values to pre-fill into the fields.
 */
AIProviderSettings.prototype._renderFields = function (providerName, prefill) {
    const entry = this._providers[providerName];
    const schema = (entry && entry.configSchema) || [];
    const values = prefill || {};

    this._rememberSection.hidden = !schema.some((field) => field.type === 'password');

    if (schema.length === 0) {
        this._fieldsContainer.innerHTML = '';
        return;
    }

    this._fieldsContainer.innerHTML = schema.map((field) => {
        const inputType = field.type === 'password' ? 'password' : 'text';
        const value = values[field.key] !== undefined ? String(values[field.key]) : '';
        const escapedValue = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const placeholder = field.placeholder !== undefined ? field.placeholder : field.label;
        const hintHtml = field.hint ? `<small class="settings-hint" id="ai-hint-${field.key}">${field.hint}</small>` : '';
        const describedBy = field.hint ? ` aria-describedby="ai-hint-${field.key}"` : '';
        return `
            <div class="settings-field">
                <label class="settings-label" for="ai-field-${field.key}">${field.label}${field.required ? ' *' : ''}</label>
                <input
                    type="${inputType}"
                    class="settings-input"
                    id="ai-field-${field.key}"
                    data-key="${field.key}"
                    value="${escapedValue}"
                    placeholder="${placeholder}"
                    aria-label="${field.label}"${describedBy}
                    ${field.required ? 'required' : ''}
                />
                ${hintHtml}
            </div>
        `;
    }).join('');
};

AIProviderSettings.prototype._collectConfig = function () {
    const config = {};
    const inputs = this._fieldsContainer.querySelectorAll('.settings-input[data-key]');
    inputs.forEach((input) => {
        config[input.dataset.key] = input.value;
    });
    return config;
};

AIProviderSettings.prototype._attachListeners = function () {
    this._select.addEventListener('change', () => {
        const newName = this._select.value;
        const prefill = newName === this._currentName ? this._currentConfig : {};
        this._renderFields(newName, prefill);
    });

    this._rememberCheckbox.addEventListener('change', () => {
        this._masterField.hidden = !this._rememberCheckbox.checked;
        this._confirmField.hidden = this._unlockMode || !this._rememberCheckbox.checked;
    });

    this._masterEye.addEventListener('click', () => {
        const show = this._masterInput.type === 'password';
        this._masterInput.type = show ? 'text' : 'password';
        this._confirmInput.type = show ? 'text' : 'password';
        this._masterEye.setAttribute('aria-pressed', String(show));
        this._masterEye.setAttribute('aria-label', show ? 'Hide master password' : 'Show master password');
    });

    this._saveBtn.addEventListener('click', () => {
        if (this._unlockMode) {
            this._submitUnlock();
            return;
        }
        const name = this._select.value;
        const config = this._collectConfig();
        const remember = !this._rememberSection.hidden && this._rememberCheckbox.checked;
        if (remember && !this._masterInput.value) {
            this._showError('Enter a master password to remember the API key.');
            return;
        }
        if (remember && this._masterInput.value !== this._confirmInput.value) {
            this._showError('Master passwords do not match.');
            return;
        }
        const masterPassword = remember ? this._masterInput.value : undefined;
        this.close();
        this._onSave(name, config, { masterPassword: masterPassword });
    });

    this._cancelBtn.addEventListener('click', () => {
        this.close();
    });

    this._dialog.querySelector('.settings-overlay').addEventListener('click', () => {
        this.close();
    });

    this._onEscape = (e) => {
        if (e.key === 'Escape' && this._dialog.style.display !== 'none') {
            this.close();
        }
    };
    document.addEventListener('keydown', this._onEscape);

    // Tab-to-accept the placeholder: in an empty field with a non-empty placeholder, plain Tab
    // fills the input with the placeholder text instead of moving focus, so the suggested value
    // (e.g. the Base URL shape) can be taken as-is and then edited. A second Tab (field now
    // non-empty) moves focus normally. Shift+Tab and fields with no placeholder are untouched.
    this._fieldsContainer.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || e.shiftKey) {
            return;
        }
        const input = e.target;
        if (input && input.classList && input.classList.contains('settings-input') &&
            input.value === '' && input.placeholder) {
            input.value = input.placeholder;
            e.preventDefault();
        }
    });
};

AIProviderSettings.prototype._showError = function (message) {
    this._errorEl.textContent = message || '';
    this._errorEl.hidden = !message;
};

AIProviderSettings.prototype._submitUnlock = function () {
    const masterPassword = this._masterInput.value;
    if (!masterPassword) {
        this._showError('Enter your master password.');
        return;
    }
    this._saveBtn.disabled = true;
    Promise.resolve(this._onUnlock(masterPassword)).then(() => {
        this.close();
    }, (err) => {
        this._showError(err && err.message ? err.message : 'Unlock failed.');
    }).then(() => {
        this._saveBtn.disabled = false;
    });
};

AIProviderSettings.prototype._setMode = function (unlock) {
    this._unlockMode = unlock;
    this._titleEl.textContent = unlock ? 'Unlock API key' : 'AI Provider Settings';
    this._saveBtn.textContent = unlock ? 'Unlock' : 'Save';
    this._providerField.hidden = unlock;
    this._fieldsContainer.hidden = unlock;
    this._rememberSection.hidden = unlock ? false : this._rememberSection.hidden;
    this._rememberCheckbox.parentNode.parentNode.hidden = unlock;
    this._masterField.hidden = unlock ? false : !this._rememberCheckbox.checked;
    this._confirmField.hidden = unlock || !this._rememberCheckbox.checked;
    this._masterInput.value = '';
    this._confirmInput.value = '';
    this._masterInput.type = 'password';
    this._confirmInput.type = 'password';
    this._masterEye.setAttribute('aria-pressed', 'false');
    this._masterEye.setAttribute('aria-label', 'Show master password');
    this._showError('');
};

/**
 * Open the modal in unlock mode: asks only for the master password and calls `onUnlock`.
 */
AIProviderSettings.prototype.openUnlock = function () {
    this._setMode(true);
    this._dialog.style.display = 'flex';
    this._previousFocus = document.activeElement;
    this._masterInput.focus();
};

/**
 * Open the modal pre-filled with the current provider selection and config.
 * @param {string} currentName
 * @param {Object} [currentConfig]
 */
AIProviderSettings.prototype.open = function (currentName, currentConfig) {
    this._currentName = currentName;
    this._currentConfig = currentConfig || {};

    this._setMode(false);
    this._rememberCheckbox.checked = false;
    this._masterField.hidden = true;
    this._confirmField.hidden = true;
    this._select.value = currentName;
    this._renderFields(currentName, this._currentConfig);

    this._dialog.style.display = 'flex';

    this._previousFocus = document.activeElement;
    const firstInput = this._fieldsContainer.querySelector('input') || this._cancelBtn;
    if (firstInput) {
        firstInput.focus();
    }
};

AIProviderSettings.prototype.close = function () {
    this._dialog.style.display = 'none';
    if (this._previousFocus) {
        this._previousFocus.focus();
        this._previousFocus = null;
    }
};

AIProviderSettings.prototype.destroy = function () {
    if (this._onEscape) {
        document.removeEventListener('keydown', this._onEscape);
        this._onEscape = null;
    }
};

module.exports = AIProviderSettings;
