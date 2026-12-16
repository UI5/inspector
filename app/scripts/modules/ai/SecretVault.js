'use strict';

/* global crypto */

const PBKDF2_ITERATIONS = 600000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function toBase64(bytes) {
    let binary = '';
    new Uint8Array(bytes).forEach((b) => { binary += String.fromCharCode(b); });
    return btoa(binary);
}

function fromBase64(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function deriveKey(masterPassword, salt, iterations) {
    const subtle = crypto.subtle;
    return subtle.importKey('raw', new TextEncoder().encode(masterPassword), 'PBKDF2', false, ['deriveKey'])
        .then((baseKey) => subtle.deriveKey(
            { name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' },
            baseKey,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt']
        ));
}

/**
 * Password-based encryption of a JSON-serializable secret (PBKDF2-SHA256 -> AES-256-GCM). The
 * returned envelope holds only ciphertext, salt, IV and the KDF iteration count, so it is safe to
 * persist; the master password is never stored.
 */
const SecretVault = {
    /**
     * @param {*} secret - JSON-serializable value.
     * @param {string} masterPassword
     * @returns {Promise<{v: number, iterations: number, salt: string, iv: string, data: string}>}
     */
    encrypt: function (secret, masterPassword) {
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
        return deriveKey(masterPassword, salt, PBKDF2_ITERATIONS)
            .then((key) => crypto.subtle.encrypt(
                { name: 'AES-GCM', iv: iv },
                key,
                new TextEncoder().encode(JSON.stringify(secret))
            ))
            .then((cipher) => ({
                v: 1,
                iterations: PBKDF2_ITERATIONS,
                salt: toBase64(salt),
                iv: toBase64(iv),
                data: toBase64(cipher)
            }));
    },

    /**
     * @param {Object} envelope - Value produced by {@link SecretVault.encrypt}.
     * @param {string} masterPassword
     * @returns {Promise<*>} Rejects with `Incorrect master password` on a wrong password or tampered data.
     */
    decrypt: function (envelope, masterPassword) {
        return deriveKey(masterPassword, fromBase64(envelope.salt), envelope.iterations)
            .then((key) => crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: fromBase64(envelope.iv) },
                key,
                fromBase64(envelope.data)
            ))
            .then(
                (plain) => JSON.parse(new TextDecoder().decode(plain)),
                () => { throw new Error('Incorrect master password'); }
            );
    }
};

module.exports = SecretVault;
