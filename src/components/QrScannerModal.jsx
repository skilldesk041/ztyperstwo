import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import { signInAnonymously } from 'firebase/auth';
import { LuX, LuCamera, LuImage, LuCheck, LuCircleAlert, LuLogIn } from 'react-icons/lu';
import { studentAuth as auth } from '../lib/firebase';

function extractQrChallenge(rawText) {
    if (!rawText) return null;
    const text = String(rawText).trim();
    const direct = text.match(/^([0-9a-f]{32})\.([0-9a-f]{48})$/i);
    if (direct) return { challengeId: direct[1].toLowerCase(), qrSecret: direct[2].toLowerCase() };
    try {
        const url = new URL(text);
        const param = url.searchParams.get('qr') || '';
        const match = param.match(/^([0-9a-f]{32})\.([0-9a-f]{48})$/i);
        if (match) return { challengeId: match[1].toLowerCase(), qrSecret: match[2].toLowerCase() };
    } catch {
        const fallback = text.match(/qr=([0-9a-f]{32})\.([0-9a-f]{48})/i);
        if (fallback) return { challengeId: fallback[1].toLowerCase(), qrSecret: fallback[2].toLowerCase() };
    }
    return null;
}

async function getAnonToken() {
    await auth.authStateReady();
    if (auth.currentUser && !auth.currentUser.isAnonymous) {
        throw new Error('Student session unavailable. Please reopen Playground.');
    }
    const user = auth.currentUser || (await signInAnonymously(auth)).user;
    return user.getIdToken();
}

export default function QrScannerModal({ open, onClose, student, deviceToken }) {
    const navigate = useNavigate();
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);
    const rafRef = useRef(null);
    const fileInputRef = useRef(null);
    const handlingRef = useRef(false);

    const [status, setStatus] = useState('scanning'); // 'scanning' | 'approving' | 'success' | 'error' | 'no-camera'
    const [message, setMessage] = useState('Point your camera at the QR code shown on your PC.');

    const stopCamera = useCallback(() => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
    }, []);

    const approveFromText = useCallback(async (rawText) => {
        if (handlingRef.current) return;
        const challenge = extractQrChallenge(rawText);
        if (!challenge) {
            setStatus('error');
            setMessage('This is not a valid Z Typers PC login QR code.');
            return;
        }
        handlingRef.current = true;
        stopCamera();
        setStatus('approving');
        setMessage('Approving PC login...');
        try {
            const token = await getAnonToken();
            const response = await fetch('/api/qr-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'approve',
                    challengeId: challenge.challengeId,
                    qrSecret: challenge.qrSecret,
                    studentId: student.id,
                    deviceToken,
                    token,
                }),
                signal: AbortSignal.timeout(15000),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.success) {
                handlingRef.current = false;
                setStatus('error');
                setMessage(data.error || 'Could not approve PC login. Refresh the QR on PC and retry.');
                return;
            }
            setStatus('success');
            setMessage(`Approved for ${data.studentName} (${data.studentId}). Your PC is logging in now!`);
            setTimeout(() => {
                onClose?.();
            }, 2400);
        } catch (err) {
            handlingRef.current = false;
            setStatus('error');
            setMessage(err.message || 'Network error while approving PC login.');
        }
    }, [student, deviceToken, stopCamera, onClose]);

    const startCamera = useCallback(async () => {
        handlingRef.current = false;
        setStatus('scanning');
        setMessage('Point your camera at the QR code shown on your PC.');
        if (!navigator.mediaDevices?.getUserMedia) {
            setStatus('no-camera');
            setMessage('Camera not available in this browser. Upload a QR photo instead.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false,
            });
            streamRef.current = stream;
            const video = videoRef.current;
            if (!video) {
                stream.getTracks().forEach((t) => t.stop());
                return;
            }
            video.srcObject = stream;
            await video.play();

            const tick = () => {
                if (handlingRef.current || !videoRef.current || !canvasRef.current) return;
                const v = videoRef.current;
                if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
                    const canvas = canvasRef.current;
                    const maxW = 480;
                    const scale = Math.min(1, maxW / v.videoWidth);
                    canvas.width = Math.round(v.videoWidth * scale);
                    canvas.height = Math.round(v.videoHeight * scale);
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    const code = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
                    if (code?.data) {
                        void approveFromText(code.data);
                        return;
                    }
                }
                rafRef.current = requestAnimationFrame(tick);
            };
            rafRef.current = requestAnimationFrame(tick);
        } catch {
            setStatus('no-camera');
            setMessage('Camera permission denied. Allow camera access or pick a photo of the QR.');
        }
    }, [approveFromText]);

    useEffect(() => {
        if (!open) {
            stopCamera();
            return undefined;
        }
        if (!student?.id || !deviceToken) {
            stopCamera();
            return undefined;
        }
        const timer = setTimeout(() => { void startCamera(); }, 60);
        return () => {
            clearTimeout(timer);
            stopCamera();
        };
    }, [open, student?.id, deviceToken, startCamera, stopCamera]);

    const handleFileSelect = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
            const canvas = canvasRef.current || document.createElement('canvas');
            const scale = Math.min(1, 900 / Math.max(img.width, img.height));
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            URL.revokeObjectURL(objectUrl);
            if (code?.data) {
                void approveFromText(code.data);
            } else {
                setStatus('error');
                setMessage('Could not detect a QR code in that photo. Try a clearer shot.');
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            setStatus('error');
            setMessage('Unable to read the selected image.');
        };
        img.src = objectUrl;
    };

    if (!open) return null;

    const isLoggedInStudent = Boolean(student?.id && deviceToken);
    const showAuthRequired = !isLoggedInStudent && status !== 'success' && status !== 'approving';

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Scan PC QR Code"
            onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 2000,
                background: 'rgba(15, 23, 42, 0.7)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div style={{
                width: '100%',
                maxWidth: '380px',
                background: 'var(--bg-secondary)',
                border: '1px solid var(--bg-glass-border)',
                borderRadius: '20px',
                padding: '20px',
                boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
                color: 'var(--text-primary)',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
            }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                            width: '34px', height: '34px', borderRadius: '10px',
                            background: 'rgba(15, 82, 232, 0.12)', color: '#0f52e8',
                            display: 'grid', placeItems: 'center',
                        }}>
                            <LuCamera size={18} strokeWidth={2} />
                        </span>
                        <div>
                            <div style={{ fontWeight: 700, fontSize: '15.5px', lineHeight: 1.2 }}>Scan PC QR</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Instant desktop login</div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close QR scanner"
                        style={{
                            width: '34px', height: '34px', borderRadius: '50%',
                            border: '1px solid var(--bg-glass-border)',
                            background: 'var(--bg-input)', color: 'var(--text-primary)',
                            display: 'grid', placeItems: 'center', cursor: 'pointer',
                        }}
                    >
                        <LuX size={18} />
                    </button>
                </div>

                {showAuthRequired ? (
                    <div style={{
                        textAlign: 'center',
                        padding: '24px 16px',
                        borderRadius: '14px',
                        background: 'var(--bg-input)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '10px',
                    }}>
                        <LuCircleAlert size={32} style={{ color: '#0f52e8' }} />
                        <strong style={{ fontSize: '15px' }}>Student Login Required</strong>
                        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
                            First log in with your Student ID on this phone, then tap Scan QR to log in on your PC.
                        </p>
                        <button
                            type="button"
                            onClick={() => { onClose?.(); navigate('/playground'); }}
                            style={{
                                marginTop: '6px',
                                height: '42px',
                                padding: '0 20px',
                                borderRadius: '999px',
                                border: 'none',
                                background: '#0f52e8',
                                color: '#fff',
                                fontWeight: 600,
                                fontSize: '13.5px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '7px',
                                cursor: 'pointer',
                            }}
                        >
                            <LuLogIn size={16} /> Go to Student Login
                        </button>
                    </div>
                ) : (
                    <>
                        <div style={{
                            position: 'relative',
                            width: '100%',
                            aspectRatio: '1 / 1',
                            borderRadius: '16px',
                            overflow: 'hidden',
                            background: '#0b1224',
                            display: 'grid',
                            placeItems: 'center',
                        }}>
                            <video
                                ref={videoRef}
                                playsInline
                                muted
                                style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: status === 'scanning' ? 'block' : 'none',
                                }}
                            />
                            <canvas ref={canvasRef} style={{ display: 'none' }} />

                            {status === 'scanning' && (
                                <div style={{
                                    position: 'absolute',
                                    width: '68%',
                                    height: '68%',
                                    border: '2px solid rgba(255,255,255,0.45)',
                                    borderRadius: '18px',
                                    boxShadow: '0 0 0 999px rgba(11,18,36,0.35)',
                                    pointerEvents: 'none',
                                }} />
                            )}

                            {status === 'success' && (
                                <div style={{ textAlign: 'center', color: '#fff', padding: '20px' }}>
                                    <span style={{
                                        width: '56px', height: '56px', borderRadius: '50%',
                                        background: '#16a34a', display: 'inline-grid', placeItems: 'center', marginBottom: '12px',
                                    }}>
                                        <LuCheck size={28} strokeWidth={2.5} />
                                    </span>
                                    <div style={{ fontSize: '16px', fontWeight: 700 }}>PC Login Approved!</div>
                                </div>
                            )}

                            {status === 'approving' && (
                                <div style={{ color: '#fff', fontWeight: 600, fontSize: '14px' }}>
                                    Approving PC login...
                                </div>
                            )}

                            {(status === 'error' || status === 'no-camera') && (
                                <div style={{ textAlign: 'center', color: '#fff', padding: '20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                                    <LuCircleAlert size={34} style={{ color: '#fbbf24' }} />
                                    <span style={{ fontSize: '13px', opacity: 0.9 }}>{message}</span>
                                </div>
                            )}
                        </div>

                        <p style={{
                            margin: 0,
                            fontSize: '13px',
                            textAlign: 'center',
                            color: status === 'error' ? 'var(--accent-danger)' : status === 'success' ? '#16a34a' : 'var(--text-secondary)',
                            fontWeight: status === 'success' ? 600 : 400,
                        }}>
                            {message}
                        </p>

                        <div style={{ display: 'flex', gap: '8px' }}>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                onChange={handleFileSelect}
                                style={{ display: 'none' }}
                            />
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                style={{
                                    flex: 1,
                                    height: '42px',
                                    borderRadius: '10px',
                                    border: '1px solid var(--bg-glass-border)',
                                    background: 'var(--bg-input)',
                                    color: 'var(--text-primary)',
                                    fontWeight: 600,
                                    fontSize: '13px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '7px',
                                    cursor: 'pointer',
                                }}
                            >
                                <LuImage size={16} /> Pick QR Photo
                            </button>
                            {(status === 'error' || status === 'no-camera') && (
                                <button
                                    type="button"
                                    onClick={() => { void startCamera(); }}
                                    style={{
                                        flex: 1,
                                        height: '42px',
                                        borderRadius: '10px',
                                        border: 'none',
                                        background: '#0f52e8',
                                        color: '#fff',
                                        fontWeight: 600,
                                        fontSize: '13px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '7px',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <LuCamera size={16} /> Retry Camera
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
