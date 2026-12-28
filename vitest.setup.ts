import '@testing-library/dom';
import { expect, afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

if (typeof Element !== 'undefined') {
    Element.prototype.scrollIntoView ??= () => {};
}

// findBy*/waitFor give up after 1 s by default. A lazy import (navbar account menu) takes longer on a loaded CI runner.
configure({ asyncUtilTimeout: 5_000 });

// Cleanup after each test
afterEach(() => {
    cleanup();
});

