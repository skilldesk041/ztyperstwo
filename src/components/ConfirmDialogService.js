let listener = null;

/**
 * Promise-based custom confirmation popup (replaces browser window.confirm globally).
 * Usage: if (!(await confirmDialog('Delete this event?', { title: 'Delete Event', confirmText: 'Delete', danger: true }))) return;
 */
export function confirmDialog(message, options = {}) {
    return new Promise((resolve) => {
        if (!listener) {
            resolve(window.confirm(message));
            return;
        }
        listener({
            open: true,
            message,
            title: options.title || 'Please Confirm',
            confirmText: options.confirmText || 'Confirm',
            cancelText: options.cancelText || 'Cancel',
            danger: options.danger !== undefined ? options.danger : /delete|remove|reset|hide|logout|disqualif/i.test(message),
            resolve,
        });
    });
}
export function subscribe(handler) {
    listener = handler;
    return () => { if (listener === handler) listener = null; };
}
