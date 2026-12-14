import '@testing-library/dom';
import { expect, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

if (typeof Element !== 'undefined') {
    Element.prototype.scrollIntoView ??= () => {};
}

// Cleanup after each test
afterEach(() => {
    cleanup();
});

