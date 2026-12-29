import { useState, useEffect, useCallback } from 'react';
import { FiAlertTriangle, FiX } from 'react-icons/fi';

import { subscribe } from "./ConfirmDialogService";


export default function ConfirmDialogHost() {
    const [state, setState] = useState({ open: false, message: '', title: '', confirmText: 'Confirm', cancelText: 'Cancel', danger: false, resolve: null });

    useEffect(() => {
        return subscribe(setState);
    }, []);

    const handleClose = useCallback((accepted) => {
        setState(prev => ({ ...prev, open: false, resolve: null }));
        state.resolve?.(accepted);
    }, [state]);

    useEffect(() => {
        if (!state.open) return;
        const onKey = (e) => {
            if (e.key === 'Escape') handleClose(false);
            if (e.key === 'Enter') handleClose(true);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [state.open, handleClose]);



    if (!state.open) return null;

    return (
        <div
            className="modal-overlay"
            onClick={() => handleClose(false)}
            style={{ zIndex: 10050, padding: '16px' }}
        >
            <div
                className="modal"
                onClick={e => e.stopPropagation()}
                role="alertdialog"
                aria-modal="true"
                style={{
                    maxWidth: '420px',
                    width: '100%',
                    padding: '22px',
                    borderRadius: '16px',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--bg-glass-border)',
                    boxShadow: 'var(--shadow-lg)',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{
                            width: '36px', height: '36px', borderRadius: '10px', flexShrink: 0,
                            background: state.danger ? 'rgba(220,38,38,0.12)' : 'var(--accent-gradient-light)',
                            color: state.danger ? 'var(--accent-danger)' : 'var(--accent-primary)',
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                            <FiAlertTriangle size={18} />
                        </span>
                        <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}>
                            {state.title}
                        </h3>
                    </div>
                    <button
                        type="button"
                        onClick={() => handleClose(false)}
                        aria-label="Close"
                        style={{
                            width: '30px', height: '30px', borderRadius: '8px',
                            border: '1px solid var(--bg-glass-border)', background: 'var(--bg-input)',
                            color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer', flexShrink: 0,
                        }}
                    >
                        <FiX size={15} />
                    </button>
                </div>

                <p style={{ margin: '0 0 20px', fontSize: '13.5px', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                    {state.message}
                </p>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => handleClose(false)}
                        className="btn btn-secondary btn-sm"
                        style={{ height: '38px', padding: '0 16px', flex: '0 1 auto' }}
                    >
                        {state.cancelText}
                    </button>
                    <button
                        type="button"
                        onClick={() => handleClose(true)}
                        className={`btn btn-sm ${state.danger ? 'btn-danger' : 'btn-primary'}`}
                        style={{ height: '38px', padding: '0 18px', flex: '0 1 auto' }}
                    >
                        {state.confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}
