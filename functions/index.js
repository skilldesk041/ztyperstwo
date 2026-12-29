const { onCall, HttpsError, onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHash, pbkdf2Sync, randomBytes, randomInt } = require("crypto");

initializeApp();
const db = getFirestore();
const adminAuth = getAuth();

// ═══════════════════════════════════════════════════════════
// 1. Initialize Super Admin (one-time setup)
// ═══════════════════════════════════════════════════════════
const ALLOWED_CORS_ORIGINS = [
    "https://ztyperstwo.vercel.app",
    "https://z-typers-testing.vercel.app",
    "https://ztypers-testing.web.app",
    "https://ztypers-testing.firebaseapp.com",
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];

exports.initSuperAdmin = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    // Only allow if NO superadmin exists yet OR caller is already superadmin
    const { targetEmail } = request.data;
    if (!targetEmail) throw new HttpsError("invalid-argument", "targetEmail is required");

    // Check if any superadmin already exists
    const existingAdmins = await db.collection("superadminData").doc("config").get();
    const initialized = existingAdmins.exists && existingAdmins.data().initialized;

    if (initialized) {
        // Only existing superadmin can re-initialize
        if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
        const callerToken = request.auth.token;
        if (callerToken.role !== "superadmin") {
            throw new HttpsError("permission-denied", "Only existing Super Admin can do this");
        }
    }

    // Find user by email
    let targetUser;
    try {
        targetUser = await adminAuth.getUserByEmail(targetEmail);
    } catch {
        throw new HttpsError("not-found", `No user found with email: ${targetEmail}`);
    }

    // Set custom claims
    await adminAuth.setCustomUserClaims(targetUser.uid, { role: "superadmin" });

    // Also update Firestore user doc
    const userDocRef = db.collection("users").doc(targetUser.uid);
    const userDoc = await userDocRef.get();
    if (userDoc.exists) {
        await userDocRef.update({ role: "superadmin" });
    }

    // Mark as initialized
    await db.collection("superadminData").doc("config").set({
        initialized: true,
        initialSuperAdmin: targetUser.uid,
        initialEmail: targetEmail,
        createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    // Log activity
    await db.collection("adminLogs").add({
        action: "INIT_SUPER_ADMIN",
        targetUid: targetUser.uid,
        targetEmail: targetEmail,
        promotedBy: request.auth ? request.auth.uid : "SYSTEM_INIT",
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, uid: targetUser.uid, message: `${targetEmail} is now Super Admin` };
});

// ═══════════════════════════════════════════════════════════
// 2. Promote User to Super Admin (restricted)
// ═══════════════════════════════════════════════════════════
exports.promoteSuperAdmin = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    // Only superadmin can call
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin can promote");
    }

    const { targetUid } = request.data;
    if (!targetUid) throw new HttpsError("invalid-argument", "targetUid is required");

    // Get target user
    let targetUser;
    try {
        targetUser = await adminAuth.getUser(targetUid);
    } catch {
        throw new HttpsError("not-found", `No user found with UID: ${targetUid}`);
    }

    // Set custom claims
    await adminAuth.setCustomUserClaims(targetUid, { role: "superadmin" });

    // Update Firestore
    const userDocRef = db.collection("users").doc(targetUid);
    if ((await userDocRef.get()).exists) {
        await userDocRef.update({ role: "superadmin" });
    }

    // Log
    await db.collection("adminLogs").add({
        action: "PROMOTE_SUPER_ADMIN",
        promotedBy: request.auth.uid,
        targetUid,
        targetEmail: targetUser.email,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, message: `${targetUser.email} promoted to Super Admin` };
});

// ═══════════════════════════════════════════════════════════
// 3. Set User Role (admin/user)
// ═══════════════════════════════════════════════════════════
exports.setUserRole = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin can change roles");
    }

    const { targetUid, newRole } = request.data;
    if (!targetUid || !newRole) throw new HttpsError("invalid-argument", "targetUid and newRole required");
    if (!["user", "admin", "superadmin"].includes(newRole)) {
        throw new HttpsError("invalid-argument", "Invalid role");
    }

    await adminAuth.setCustomUserClaims(targetUid, { role: newRole });

    const userDocRef = db.collection("users").doc(targetUid);
    if ((await userDocRef.get()).exists) {
        await userDocRef.update({ role: newRole });
    }

    await db.collection("adminLogs").add({
        action: "SET_ROLE",
        promotedBy: request.auth.uid,
        targetUid,
        newRole,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, message: `Role set to ${newRole}` };
});

// ═══════════════════════════════════════════════════════════
// 4. Disable/Enable User
// ═══════════════════════════════════════════════════════════
exports.toggleUserAccess = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const { targetUid, disabled } = request.data;
    if (!targetUid || typeof disabled !== "boolean") {
        throw new HttpsError("invalid-argument", "targetUid and disabled (boolean) required");
    }

    await adminAuth.updateUser(targetUid, { disabled });

    await db.collection("adminLogs").add({
        action: disabled ? "DISABLE_USER" : "ENABLE_USER",
        promotedBy: request.auth.uid,
        targetUid,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, message: disabled ? "User disabled" : "User enabled" };
});

// ═══════════════════════════════════════════════════════════
// 5. List All Users (paginated)
// ═══════════════════════════════════════════════════════════
exports.listAllUsers = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const { pageToken, maxResults } = request.data || {};
    const listResult = await adminAuth.listUsers(maxResults || 100, pageToken || undefined);

    const users = listResult.users.map(u => ({
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        disabled: u.disabled,
        role: u.customClaims?.role || "user",
        creationTime: u.metadata.creationTime,
        lastSignInTime: u.metadata.lastSignInTime,
    }));

    return {
        users,
        pageToken: listResult.pageToken || null,
    };
});

// ═══════════════════════════════════════════════════════════
// 6. Set Maintenance Mode
// ═══════════════════════════════════════════════════════════
exports.setMaintenanceMode = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const { enabled, message } = request.data;
    await db.collection("appConfig").doc("maintenance").set({
        enabled: !!enabled,
        message: message || "System under maintenance. Please try again later.",
        updatedBy: request.auth.uid,
        updatedAt: FieldValue.serverTimestamp(),
    });

    await db.collection("adminLogs").add({
        action: enabled ? "MAINTENANCE_ON" : "MAINTENANCE_OFF",
        promotedBy: request.auth.uid,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true };
});

// ═══════════════════════════════════════════════════════════
// 7. Get Admin Activity Logs
// ═══════════════════════════════════════════════════════════
exports.getAdminLogs = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const { limit: queryLimit } = request.data || {};
    const snap = await db.collection("adminLogs")
        .orderBy("timestamp", "desc")
        .limit(queryLimit || 50)
        .get();

    const logs = snap.docs.map(d => ({
        id: d.id,
        ...d.data(),
        timestamp: d.data().timestamp?.toDate?.()?.toISOString() || null,
    }));

    return { logs };
});

// ═══════════════════════════════════════════════════════════
// 8. Force Logout All Users (revoke tokens)
// ═══════════════════════════════════════════════════════════
exports.forceLogoutAll = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const listResult = await adminAuth.listUsers(1000);
    const revokePromises = listResult.users.map(u =>
        adminAuth.revokeRefreshTokens(u.uid)
    );
    await Promise.all(revokePromises);

    await db.collection("adminLogs").add({
        action: "FORCE_LOGOUT_ALL",
        promotedBy: request.auth.uid,
        usersAffected: listResult.users.length,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, usersAffected: listResult.users.length };
});

// ═══════════════════════════════════════════════════════════
// 9. Create Admin (Super Admin only)
// ═══════════════════════════════════════════════════════════
exports.createAdmin = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin can create admins");
    }

    const { email, password, displayName, instituteName } = request.data;
    if (!email || !password) throw new HttpsError("invalid-argument", "Email and password required");
    if (password.length < 6) throw new HttpsError("invalid-argument", "Password must be at least 6 characters");

    // Create Firebase Auth user
    let newUser;
    try {
        newUser = await adminAuth.createUser({
            email,
            password,
            displayName: displayName || email.split('@')[0],
        });
    } catch (e) {
        throw new HttpsError("already-exists", `Could not create user: ${e.message}`);
    }

    // Set admin role
    await adminAuth.setCustomUserClaims(newUser.uid, { role: "admin" });

    // Create institute
    const instituteRef = await db.collection("institutes").add({
        name: instituteName || `${displayName || email}'s Institute`,
        createdBy: newUser.uid,
        createdAt: FieldValue.serverTimestamp(),
        status: "active",
    });

    // Create Firestore user doc
    await db.collection("users").doc(newUser.uid).set({
        name: displayName || email.split('@')[0],
        email,
        role: "admin",
        instituteId: instituteRef.id,
        instituteName: instituteName || `${displayName || email}'s Institute`,
        createdAt: FieldValue.serverTimestamp(),
        status: "active",
    });

    // Log
    await db.collection("adminLogs").add({
        action: "CREATE_ADMIN",
        createdBy: request.auth.uid,
        targetUid: newUser.uid,
        targetEmail: email,
        instituteName: instituteName || '',
        timestamp: FieldValue.serverTimestamp(),
    });

    return {
        success: true,
        uid: newUser.uid,
        instituteId: instituteRef.id,
        message: `Admin ${email} created successfully`,
    };
});

// ═══════════════════════════════════════════════════════════
// 10. Delete / Terminate Admin (Super Admin only)
// ═══════════════════════════════════════════════════════════
exports.deleteAdmin = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin");
    }

    const { targetUid, action } = request.data; // action: 'suspend' | 'terminate' | 'delete'
    if (!targetUid) throw new HttpsError("invalid-argument", "targetUid required");

    // Get target user info
    let targetUser;
    try {
        targetUser = await adminAuth.getUser(targetUid);
    } catch (e) {
        throw new HttpsError("not-found", `User not found: ${e.message}`);
    }

    // Prevent deleting superadmin
    if (targetUser.customClaims?.role === "superadmin") {
        throw new HttpsError("permission-denied", "Cannot modify a Super Admin account");
    }

    const userDocRef = db.collection("users").doc(targetUid);

    if (action === 'suspend') {
        await adminAuth.updateUser(targetUid, { disabled: true });
        await adminAuth.setCustomUserClaims(targetUid, { role: "user" });
        if ((await userDocRef.get()).exists) {
            await userDocRef.update({ role: "user", status: "suspended", suspendedAt: FieldValue.serverTimestamp() });
        }
    } else if (action === 'terminate') {
        await adminAuth.updateUser(targetUid, { disabled: true });
        await adminAuth.setCustomUserClaims(targetUid, { role: "user" });
        if ((await userDocRef.get()).exists) {
            await userDocRef.update({ role: "user", status: "terminated", terminatedAt: FieldValue.serverTimestamp() });
        }
    } else {
        // Full delete — disable account
        await adminAuth.updateUser(targetUid, { disabled: true });
        await adminAuth.setCustomUserClaims(targetUid, {});
        if ((await userDocRef.get()).exists) {
            await userDocRef.update({ role: "deleted", status: "deleted", deletedAt: FieldValue.serverTimestamp() });
        }
    }

    await db.collection("adminLogs").add({
        action: `ADMIN_${(action || 'delete').toUpperCase()}`,
        promotedBy: request.auth.uid,
        targetUid,
        targetEmail: targetUser.email,
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, message: `Admin ${targetUser.email} — ${action || 'deleted'}` };
});

// ═══════════════════════════════════════════════════════════
// 11. Erase Institute Data (Super Admin only, DESTRUCTIVE)
// ═══════════════════════════════════════════════════════════
exports.eraseInstituteData = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Login required");
    if (request.auth.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only Super Admin can erase data");
    }

    const { instituteId, confirmName, confirmCode } = request.data;
    if (!instituteId || !confirmName || !confirmCode) {
        throw new HttpsError("invalid-argument", "instituteId, confirmName, and confirmCode required");
    }

    // Verify institute exists
    const instDoc = await db.collection("institutes").doc(instituteId).get();
    if (!instDoc.exists) throw new HttpsError("not-found", "Institute not found");

    // Verify confirmation name matches
    if (instDoc.data().name !== confirmName) {
        throw new HttpsError("failed-precondition", "Institute name does not match confirmation");
    }

    // Verify confirmation code
    if (confirmCode !== "ERASE-CONFIRM") {
        throw new HttpsError("failed-precondition", "Invalid confirmation code");
    }

    // Delete students for this institute
    const studentsSnap = await db.collection("students").where("instituteId", "==", instituteId).get();
    const batch1 = db.batch();
    studentsSnap.docs.forEach(d => batch1.delete(d.ref));
    if (studentsSnap.size > 0) await batch1.commit();

    // Delete batches for this institute
    const batchesSnap = await db.collection("batches").where("instituteId", "==", instituteId).get();
    const batch2 = db.batch();
    batchesSnap.docs.forEach(d => batch2.delete(d.ref));
    if (batchesSnap.size > 0) await batch2.commit();

    // Delete institute settings sub-collection
    const settingsSnap = await db.collection("institutes").doc(instituteId).collection("settings").get();
    const batch3 = db.batch();
    settingsSnap.docs.forEach(d => batch3.delete(d.ref));
    if (settingsSnap.size > 0) await batch3.commit();

    // Mark institute as erased (don't delete the doc for audit trail)
    await db.collection("institutes").doc(instituteId).update({
        status: "erased",
        erasedAt: FieldValue.serverTimestamp(),
        erasedBy: request.auth.uid,
    });

    // Log
    await db.collection("adminLogs").add({
        action: "ERASE_INSTITUTE_DATA",
        promotedBy: request.auth.uid,
        instituteId,
        instituteName: instDoc.data().name,
        studentsDeleted: studentsSnap.size,
        batchesDeleted: batchesSnap.size,
        timestamp: FieldValue.serverTimestamp(),
    });

    return {
        success: true,
        message: `Institute "${instDoc.data().name}" data erased`,
        studentsDeleted: studentsSnap.size,
        batchesDeleted: batchesSnap.size,
    };
});

// ═══════════════════════════════════════════════════════════
// 12. Create Razorpay Order
// ═══════════════════════════════════════════════════════════
exports.createRazorpayOrder = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    const { instituteId, amount, currency, notes, userId } = request.data || {};

    if (!amount || typeof amount !== "number" || amount <= 0) {
        throw new HttpsError("invalid-argument", "A valid amount greater than 0 is required");
    }

    try {
        let keyId, keySecret, paymentMode;

        // If instituteId is provided, load specific keys. Otherwise, fallback to global platform keys.
        if (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "") {
            // Fetch payment settings from Firestore for the specific institute
            const settingsRef = db.collection("institutes")
                .doc(instituteId)
                .collection("settings")
                .doc("payment");
            const settingsSnap = await settingsRef.get();

            if (!settingsSnap.exists) {
                throw new HttpsError("failed-precondition", "Payment gateway is not configured for this institute");
            }

            const data = settingsSnap.data();
            keyId = data.razorpayKeyId;
            keySecret = data.razorpayKeySecret;
            paymentMode = data.paymentMode;
        } else {
            // Fetch global settings
            const publicSnap = await db.collection("appConfig").doc("payment").get();
            const privateSnap = await db.collection("appConfig").doc("payment_private").get();

            if (!publicSnap.exists || !privateSnap.exists) {
                throw new HttpsError("failed-precondition", "Global payment gateway is not configured");
            }

            const publicData = publicSnap.data();
            const privateData = privateSnap.data();

            keyId = publicData.razorpayKey || publicData.razorpayKeyId;
            keySecret = privateData.razorpaySecret || privateData.razorpayKeySecret;
            paymentMode = publicData.paymentMode || "test";
        }

        if (!keyId || !keySecret) {
            throw new HttpsError("failed-precondition", "Razorpay credentials are not fully configured");
        }

        const Razorpay = require("razorpay");
        const razorpay = new Razorpay({
            key_id: keyId,
            key_secret: keySecret,
        });

        const amountInPaise = Math.round(amount * 100);
        const options = {
            amount: amountInPaise,
            currency: currency || "INR",
            receipt: `rcpt_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            notes: notes || {},
        };

        const order = await razorpay.orders.create(options);

        // Save order details to Firestore
        const paymentDocData = {
            orderId: order.id,
            amount: amount, // standard amount in Rupees
            amountInPaise: order.amount,
            currency: order.currency,
            receipt: order.receipt,
            status: "created",
            mode: paymentMode || "test",
            userId: userId || null,
            createdAt: FieldValue.serverTimestamp(),
            metadata: notes || {},
        };

        if (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "") {
            await db.collection("institutes")
                .doc(instituteId)
                .collection("payments")
                .doc(order.id)
                .set(paymentDocData);
        } else {
            await db.collection("payments")
                .doc(order.id)
                .set(paymentDocData);
        }

        return {
            keyId: keyId,
            orderId: order.id,
            amount: order.amount, // in paise
            currency: order.currency,
        };
    } catch (error) {
        console.error("Error creating Razorpay order:", error);
        if (error instanceof HttpsError) {
            throw error;
        }
        throw new HttpsError("internal", error.message || "Failed to create Razorpay order");
    }
});

// ═══════════════════════════════════════════════════════════
// 13. Verify Razorpay Payment Signature
// ═══════════════════════════════════════════════════════════
exports.verifyRazorpayPayment = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    const { instituteId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = request.data || {};

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        throw new HttpsError("invalid-argument", "Missing required verification fields");
    }

    try {
        let keySecret;

        if (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "") {
            const settingsRef = db.collection("institutes")
                .doc(instituteId)
                .collection("settings")
                .doc("payment");
            const settingsSnap = await settingsRef.get();

            if (!settingsSnap.exists) {
                throw new HttpsError("failed-precondition", "Payment configuration not found");
            }

            keySecret = settingsSnap.data().razorpayKeySecret;
        } else {
            const privateSnap = await db.collection("appConfig").doc("payment_private").get();
            if (!privateSnap.exists) {
                throw new HttpsError("failed-precondition", "Global payment configuration not found");
            }
            keySecret = privateSnap.data().razorpaySecret || privateSnap.data().razorpayKeySecret;
        }

        if (!keySecret) {
            throw new HttpsError("failed-precondition", "Razorpay secret key not found");
        }

        // Verify signature
        const crypto = require("crypto");
        const generatedSignature = crypto
            .createHmac("sha256", keySecret)
            .update(razorpayOrderId + "|" + razorpayPaymentId)
            .digest("hex");

        const isValid = generatedSignature === razorpaySignature;

        const paymentRef = (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "")
            ? db.collection("institutes").doc(instituteId).collection("payments").doc(razorpayOrderId)
            : db.collection("payments").doc(razorpayOrderId);

        const paymentSnap = await paymentRef.get();

        // Avoid duplicate updates or duplicate actions if already processed
        if (paymentSnap.exists && paymentSnap.data().status === "success") {
            return { success: true };
        }

        if (isValid) {
            // Update Firestore log to success
            await paymentRef.set({
                status: "success",
                paymentId: razorpayPaymentId,
                signature: razorpaySignature,
                completedAt: FieldValue.serverTimestamp(),
            }, { merge: true });

            return { success: true };
        } else {
            // Update Firestore log to failed
            await paymentRef.set({
                status: "failed",
                paymentId: razorpayPaymentId,
                signature: razorpaySignature,
                error: "Signature verification failed",
                completedAt: FieldValue.serverTimestamp(),
            }, { merge: true });

            return { success: false, error: "Signature verification failed" };
        }
    } catch (error) {
        console.error("Error verifying Razorpay payment:", error);
        if (error instanceof HttpsError) {
            throw error;
        }
        throw new HttpsError("internal", error.message || "Failed to verify Razorpay payment");
    }
});

// ═══════════════════════════════════════════════════════════
// 14. Razorpay Webhook Receiver
// ═══════════════════════════════════════════════════════════
exports.razorpayWebhook = onRequest({ region: "asia-south1" }, async (req, res) => {
    // Only allow POST requests
    if (req.method !== "POST") {
        return res.status(405).send("Method Not Allowed");
    }

    const { instituteId } = req.query;
    const signature = req.headers["x-razorpay-signature"];
    if (!signature) {
        return res.status(400).send("Missing x-razorpay-signature header");
    }

    try {
        let webhookSecret;

        // If instituteId is provided, get specific webhook secret. Otherwise, get global webhook secret.
        if (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "") {
            const settingsRef = db.collection("institutes")
                .doc(instituteId)
                .collection("settings")
                .doc("payment");
            const settingsSnap = await settingsRef.get();

            if (!settingsSnap.exists) {
                return res.status(400).send("Payment settings not found for this institute");
            }

            webhookSecret = settingsSnap.data().razorpayWebhookSecret;
        } else {
            const privateSnap = await db.collection("appConfig").doc("payment_private").get();
            if (!privateSnap.exists) {
                return res.status(400).send("Global payment settings not found");
            }
            webhookSecret = privateSnap.data().razorpayWebhookSecret || privateSnap.data().razorpaySecret;
        }

        if (!webhookSecret) {
            return res.status(400).send("Webhook secret not configured");
        }

        // Verify webhook signature
        const crypto = require("crypto");
        const computedSignature = crypto
            .createHmac("sha256", webhookSecret)
            .update(req.rawBody)
            .digest("hex");

        if (computedSignature !== signature) {
            return res.status(400).send("Invalid webhook signature");
        }

        // Extract payload details
        const event = req.body.event;
        const payload = req.body.payload;

        if (event === "payment.captured") {
            const paymentEntity = payload.payment.entity;
            const orderId = paymentEntity.order_id;
            const paymentId = paymentEntity.id;
            const amountInPaise = paymentEntity.amount;

            if (orderId) {
                const paymentRef = (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "")
                    ? db.collection("institutes").doc(instituteId).collection("payments").doc(orderId)
                    : db.collection("payments").doc(orderId);
                
                const snap = await paymentRef.get();
                if (!snap.exists || snap.data().status !== "success") {
                    await paymentRef.set({
                        status: "success",
                        paymentId: paymentId,
                        amount: amountInPaise / 100,
                        amountInPaise: amountInPaise,
                        currency: paymentEntity.currency,
                        webhookVerified: true,
                        completedAt: FieldValue.serverTimestamp(),
                    }, { merge: true });
                    console.log(`Payment successful logged via Webhook: ${paymentId} for Order: ${orderId}`);
                }
            }
        } else if (event === "payment.failed") {
            const paymentEntity = payload.payment.entity;
            const orderId = paymentEntity.order_id;
            const paymentId = paymentEntity.id;
            const errorDescription = paymentEntity.error_description || "Payment failed";

            if (orderId) {
                const paymentRef = (instituteId && instituteId !== "undefined" && instituteId !== "null" && instituteId.trim() !== "")
                    ? db.collection("institutes").doc(instituteId).collection("payments").doc(orderId)
                    : db.collection("payments").doc(orderId);
                
                await paymentRef.set({
                    status: "failed",
                    paymentId: paymentId,
                    error: errorDescription,
                    webhookVerified: true,
                    completedAt: FieldValue.serverTimestamp(),
                }, { merge: true });
                console.log(`Payment failed logged via Webhook: ${paymentId} for Order: ${orderId}`);
            }
        }

        return res.status(200).send("OK");
    } catch (error) {
        console.error("Webhook processing error:", error);
        return res.status(500).send("Internal Server Error");
    }
});

// ═══════════════════════════════════════════════════════════
// 15. SECURE STUDENT AUTHENTICATION (Salted Hash & Custom Token)
// ═══════════════════════════════════════════════════════════
const crypto = require("crypto");

function hashStudentPassword(password, salt) {
    if (!salt) {
        salt = crypto.randomBytes(16).toString("hex");
    }
    const hash = crypto.pbkdf2Sync(password, salt, 10000, 32, "sha256").toString("hex");
    return { hash, salt };
}

function verifyStudentPassword(password, storedHash, storedSalt) {
    if (!password || !storedHash || !storedSalt) return false;
    const { hash } = hashStudentPassword(password, storedSalt);
    return hash === storedHash;
}

exports.studentLogin = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    const { studentId, password, forceOverride, deviceInfo, location } = request.data || {};

    if (!studentId || !password) {
        throw new HttpsError("invalid-argument", "Student ID and Password are required.");
    }

    const trimmedId = String(studentId).trim().toUpperCase();
    const trimmedPassword = String(password).trim();

    // 1. Find the student doc by ID or studentId field
    let studentDocSnap = await db.collection("students").doc(trimmedId).get();
    let studentDocId = trimmedId;

    if (!studentDocSnap.exists) {
        const qSnap = await db.collection("students").where("studentId", "==", trimmedId).limit(1).get();
        if (qSnap.empty) {
            throw new HttpsError("not-found", "Student ID not found. Ask your admin for correct credentials.");
        }
        studentDocSnap = qSnap.docs[0];
        studentDocId = studentDocSnap.id;
    }

    const studentData = studentDocSnap.data();

    // 2. Check disabled / suspended status
    const status = studentData.status || "active";
    if (status === "disabled" || status === "suspended") {
        if (studentData.disableUntil && new Date(studentData.disableUntil) <= new Date()) {
            // Auto re-enable expired suspension
            await db.collection("students").doc(studentDocId).update({
                status: "active",
                disableNote: "",
                disabledAt: null,
                disableUntil: null,
            });
            studentData.status = "active";
        } else {
            return {
                success: false,
                status: "disabled",
                disabledStudent: {
                    disableNote: studentData.disableNote || "Your account has been temporarily disabled by the administrator.",
                    disabledAt: studentData.disabledAt || null,
                    disableUntil: studentData.disableUntil || null,
                    status,
                },
            };
        }
    }

    // 3. Password Verification & Auto-Migration
    let passwordValid = false;
    if (typeof studentData.passwordHash === "string" && studentData.passwordSalt) {
        // Modern salted hash check
        passwordValid = verifyStudentPassword(trimmedPassword, studentData.passwordHash, studentData.passwordSalt);
    } else if (studentData.passwordHash && typeof studentData.passwordHash === "object" && studentData.passwordHash.hash && studentData.passwordHash.salt) {
        // Legacy nested { hash, salt } object created by older admin/seeder code
        passwordValid = verifyStudentPassword(trimmedPassword, studentData.passwordHash.hash, studentData.passwordHash.salt);
        if (passwordValid) {
            await db.collection("students").doc(studentDocId).update({
                passwordHash: studentData.passwordHash.hash,
                passwordSalt: studentData.passwordHash.salt,
                migratedAt: FieldValue.serverTimestamp(),
            });
        }
    } else if (studentData.password) {
        // Legacy plaintext password check
        if (String(studentData.password).trim() === trimmedPassword) {
            passwordValid = true;
            // Transparent Safe Migration to Salted Hash!
            const { hash, salt } = hashStudentPassword(trimmedPassword);
            await db.collection("students").doc(studentDocId).update({
                passwordHash: hash,
                passwordSalt: salt,
                password: FieldValue.delete(), // Wipe plaintext password!
                migratedAt: FieldValue.serverTimestamp(),
            });
        }
    }

    if (!passwordValid) {
        throw new HttpsError("unauthenticated", "Incorrect password. Please try again.");
    }

    // 4. Single-Device Session Check
    const SESSION_DURATION = 60 * 60 * 1000; // 1 hour
    const sessionRef = db.collection("student_sessions").doc(studentDocId);
    const sessionSnap = await sessionRef.get();

    if (sessionSnap.exists && !forceOverride) {
        const sesData = sessionSnap.data();
        const sesAge = Date.now() - (sesData.loginAt || 0);
        if (sesAge < SESSION_DURATION) {
            return {
                success: false,
                duplicateDevice: true,
                message: "This account is currently active on another device.",
            };
        }
    }

    const now = Date.now();
    const deviceToken = `${now}_${Math.random().toString(36).slice(2, 10)}`;

    // 5. Register session in Firestore
    await sessionRef.set({
        studentId: studentData.studentId || studentDocId,
        studentName: studentData.name,
        instituteId: studentData.instituteId || "",
        batch: studentData.batch || "",
        deviceToken,
        loginAt: now,
        device: deviceInfo?.device || "Desktop",
        browser: deviceInfo?.browser || "Browser",
        updatedAt: FieldValue.serverTimestamp(),
    });

    // 6. Log session in session_logs
    try {
        await db.collection("session_logs").add({
            studentId: studentData.studentId || studentDocId,
            studentName: studentData.name,
            instituteId: studentData.instituteId || "",
            loginAt: new Date().toISOString(),
            location: location || "Unknown Location",
            device: deviceInfo?.device || "Desktop",
            browser: deviceInfo?.browser || "Browser",
            os: deviceInfo?.os || "Other",
            platform: deviceInfo?.platform || "",
            sessionDurationMs: SESSION_DURATION,
        });
    } catch (logErr) {
        console.warn("Session log creation failed:", logErr);
    }

    // 7. Create Firebase Auth Custom Token for the student
    const studentUid = `student_${studentDocId}`;
    const customToken = await adminAuth.createCustomToken(studentUid, {
        role: "student",
        studentId: studentData.studentId || studentDocId,
        instituteId: studentData.instituteId || "",
        batch: studentData.batch || "",
    });

    // 8. Return sanitized payload (password and salt NEVER returned!)
    return {
        success: true,
        customToken,
        deviceToken,
        loginTime: now,
        student: {
            id: studentDocId,
            studentId: studentData.studentId || studentDocId,
            name: studentData.name,
            instituteId: studentData.instituteId || "",
            batch: studentData.batch || "",
            status: studentData.status || "active",
            role: "student",
        },
    };
});

exports.changeStudentPassword = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required");

    const { targetStudentId, newPassword } = request.data || {};
    if (!targetStudentId || !newPassword) {
        throw new HttpsError("invalid-argument", "Student ID and new password are required");
    }

    const callerToken = request.auth.token;
    const isStudentSelf = request.auth.uid === `student_${targetStudentId}`;
    const isAdmin = callerToken.role === "admin" || callerToken.role === "superadmin";

    if (!isStudentSelf && !isAdmin) {
        throw new HttpsError("permission-denied", "Unauthorized to change this password");
    }

    const studentRef = db.collection("students").doc(targetStudentId);
    const snap = await studentRef.get();
    if (!snap.exists) throw new HttpsError("not-found", "Student not found");

    const { hash, salt } = hashStudentPassword(String(newPassword).trim());
    await studentRef.update({
        passwordHash: hash,
        passwordSalt: salt,
        password: FieldValue.delete(), // ensure no plaintext password remains
        updatedAt: FieldValue.serverTimestamp(),
    });

    // Invalidate existing sessions to force re-login with new password
    await db.collection("student_sessions").doc(targetStudentId).delete().catch(() => {});

    return { success: true, message: "Password updated securely." };
});

// ═══════════════════════════════════════════════════════════
// 16. SERVER-AUTHORITATIVE COMPETITION SCORING ENGINE
// ═══════════════════════════════════════════════════════════

/**
 * Replays keystroke log against reference paragraph to verify true keystrokes, errors and timing
 */
function replayKeystrokes(paragraph, keystrokes, startTimeMs, maxDurationSec) {
    if (!Array.isArray(keystrokes) || keystrokes.length === 0) {
        return null;
    }

    let charIndex = 0;
    let correctChars = 0;
    let incorrectChars = 0;
    let mistakes = 0;
    let backspaceCount = 0;
    let totalTyped = 0;
    const samples = new Map();
    const submittedCharacters = [];
    const endTimeMs = startTimeMs + maxDurationSec * 1000;
    let lastTimestamp = startTimeMs;
    let prevKeystrokeTs = null;
    const charStates = new Array(paragraph.length).fill("pending");

    for (let i = 0; i < keystrokes.length; i++) {
        const event = keystrokes[i];
        if (!event || typeof event !== "object") continue;

        const { key, timestamp } = event;
        const ts = Number(timestamp);
        if (!Number.isFinite(ts) || ts > endTimeMs || ts > Date.now()) continue;

        // Anti-Cheat: Reject timestamps that go backwards
        if (ts < startTimeMs || ts < lastTimestamp - 100) {
            continue; // Ignore replayed / impossible backwards timestamps
        }
        lastTimestamp = Math.max(lastTimestamp, ts);

        // Anti-Cheat: Minimum realistic keystroke interval check (e.g. impossible bot burst)
        if (prevKeystrokeTs !== null && (ts - prevKeystrokeTs) < 10) {
            // Less than 10ms between keystrokes is physically impossible for human typists
            mistakes++;
        }
        prevKeystrokeTs = ts;

        if (key === "Backspace") {
            backspaceCount++;
            if (charIndex > 0) {
                const prevIdx = charIndex - 1;
                const prevCharState = charStates[prevIdx];
                if (prevCharState === "correct") {
                    correctChars = Math.max(0, correctChars - 1);
                } else if (prevCharState === "incorrect") {
                    incorrectChars = Math.max(0, incorrectChars - 1);
                }
                submittedCharacters.pop();
                charStates[prevIdx] = "pending";
                charIndex = prevIdx;
            }
            continue;
        }

        if (typeof key !== "string" || key.length !== 1) {
            continue;
        }

        if (charIndex >= paragraph.length) {
            break;
        }

        const expected = paragraph[charIndex];
        const isCorrect = key === expected;

        submittedCharacters.push(key);
        charStates[charIndex] = isCorrect ? "correct" : "incorrect";
        totalTyped++;
        if (isCorrect) {
            correctChars++;
        } else {
            incorrectChars++;
            mistakes++;
        }
        charIndex++;
        const time = (lastTimestamp - startTimeMs) / 1000;
        const point = calculateAuthoritativeScore(correctChars, totalTyped, time);
        samples.set(Math.floor(time / Math.max(1, maxDurationSec / 300)), {
            time, totalTyped, wpm: point.wpm, accuracy: point.accuracy,
            progress: 100 * charIndex / paragraph.length,
            grossWpm: Math.round(totalTyped * 120 / Math.max(time, 0.1)) / 10,
        });
    }

    return {
        samples: [...samples.values()],
        submittedText: submittedCharacters.join(""),
        correctChars,
        incorrectChars,
        mistakes,
        backspaceCount,
        totalTyped,
        charIndex,
    };
}

/**
 * Server-authoritative calculation of WPM, Accuracy, and Score
 */
function calculateAuthoritativeScore(correctChars, totalTyped, elapsedSeconds) {
    const safeElapsed = Math.max(0.1, Number(elapsedSeconds) || 0);
    const safeCorrect = Math.max(0, Number(correctChars) || 0);
    const safeTotal = Math.max(safeCorrect, Number(totalTyped) || safeCorrect);

    // Standard 5-character normalized WPM: WPM = (correctChars / 5) / (elapsedSeconds / 60)
    const minutes = safeElapsed / 60;
    const rawWpm = (safeCorrect / 5) / minutes;
    const wpm = Math.min(250, Math.round(rawWpm * 10) / 10); // Cap at 250 WPM (human limit)

    // Accuracy: (correctChars / totalTyped) * 100
    const rawAccuracy = safeTotal > 0 ? (safeCorrect / safeTotal) * 100 : 100;
    const accuracy = Math.min(100, Math.max(0, Math.round(rawAccuracy * 10) / 10));

    // Score: WPM * (Accuracy / 100)
    const score = Math.round((wpm * (accuracy / 100)) * 10) / 10;

    return { wpm, accuracy, score };
}

const asMillis = value => value?.toMillis?.() ?? Date.parse(value);

function participantKey(registration) {
    return registration.ownerUid || (registration.studentId ? "student_" + registration.studentId : null);
}

function assertRoundOpen(round, started, deadline) {
    const now = Date.now();
    if (round.status !== "active" || round.finalizedAt ||
        !Number.isFinite(started) || !Number.isFinite(deadline) || now < started || now >= deadline) {
        throw new HttpsError("failed-precondition", "Competition is outside the typing window.");
    }
}

function assertSelected(round, studentId, session) {
    if ((round.selectedStudentIds?.length && !round.selectedStudentIds.includes(studentId) && !round.selectedStudentIds.includes(session.studentId)) ||
        (round.instituteId && round.instituteId !== session.instituteId) ||
        (round.batchId && !round.selectedStudentIds?.length && round.batchId !== session.batchId && round.batchId !== session.batch)) {
        throw new HttpsError("permission-denied", "This session is not enrolled in the round.");
    }
}

async function confirmedEnrollment(transaction, competition, uid) {
    if (!competition.eventId) throw new HttpsError("permission-denied", "Missing event.");
    const query = db.collection("event_enrollments").where("eventId", "==", competition.eventId)
        .where("ownerUid", "==", uid);
    const matches = await transaction.get(query);
    const registration = matches.docs.find(item => item.data().status === "confirmed");
    if (!registration) throw new HttpsError("permission-denied", "Confirmed enrollment required.");
    return registration.data();
}

exports.recordArenaCheckpoint = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async request => {
    const { competitionId, studentId, deviceToken, roundStartedAt, sessionId, keystrokes } = request.data || {};
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Sign in to compete.");
    const event = !!competitionId;
    const id = event ? uid : studentId;
    if (typeof id !== "string" || !id || id.includes("/") || (event &&
        (typeof competitionId !== "string" || competitionId.includes("/"))) ||
        (!event && (uid !== "student_" + id || !deviceToken)) ||
        typeof sessionId !== "string" || !/^[a-f0-9-]{36}$/.test(sessionId) ||
        !Array.isArray(keystrokes) || keystrokes.length > (event ? 10000 : 20000)) {
        throw new HttpsError("invalid-argument", "Invalid checkpoint.");
    }
    const ref = event ? db.collection("competitions").doc(competitionId) : db.doc("settings/playground");
    return db.runTransaction(async tx => {
        const round = (await tx.get(ref)).data() || {};
        const start = asMillis(event ? round.startTime : round.startedAt);
        const end = round.endsAt ? asMillis(round.endsAt) : start + round.duration * 1000;
        assertRoundOpen(round, start, end);
        let profile;
        if (event) {
            profile = await confirmedEnrollment(tx, round, uid);
        } else {
            if (!roundStartedAt || roundStartedAt !== round.roundStartedAt) throw new HttpsError("failed-precondition", "Round changed.");
            profile = (await tx.get(db.collection("student_sessions").doc(id))).data();
            if (profile?.deviceToken !== deviceToken) throw new HttpsError("permission-denied", "Session expired.");
            assertSelected(round, id, profile);
        }
        const key = event ? "event_" + competitionId : "playground_" + roundStartedAt;
        const checkpoint = db.collection("competition_history").doc(key).collection("checkpoints").doc(id);
        const result = event ? ref.collection("participants").doc(id) : db.collection("playground_participants").doc(id);
        const old = (await tx.get(checkpoint)).data();
        const previous = (await tx.get(result)).data();
        if (previous?.serverVerified && (event || previous.roundStartedAt === roundStartedAt)) return { locked: true };
        const now = Date.now();
        if (old && old.sessionId !== sessionId && now - old.lastSeen < 30000) {
            throw new HttpsError("already-exists", "Another active typing session owns this entry.");
        }
        if (old && now - old.lastSeen < 4000) return { retry: true };
        let prior = start;
        for (const stroke of keystrokes) {
            if (!stroke || typeof stroke.key !== "string" || (stroke.key !== "Backspace" && stroke.key.length !== 1) ||
                !Number.isFinite(stroke.timestamp) || stroke.timestamp < prior || stroke.timestamp >= end || stroke.timestamp > now) {
                throw new HttpsError("invalid-argument", "Invalid key or timestamp.");
            }
            prior = stroke.timestamp;
        }
        const prefix = count => createHash("sha256").update(JSON.stringify(keystrokes.slice(0,count)
            .map(({key,timestamp}) => [key,timestamp]))).digest("hex");
        if (old && (keystrokes.length < old.count || prefix(old.count) !== old.digest)) {
            throw new HttpsError("failed-precondition", "Previously accepted input changed.");
        }
        const record = {
            sessionId, lastSeen: now, count: keystrokes.length, digest: prefix(keystrokes.length),
            name: profile.studentName || profile.name || id, studentId: profile.studentId || id,
            lastInput: old?.lastInput ?? null, performance: old?.performance ?? null,
        };
        if (keystrokes.length && keystrokes.length !== old?.count) {
            const replay = replayKeystrokes(round.paragraph, keystrokes, start, (end-start)/1000);
            const elapsed = Math.max(0.1,(now-start)/1000);
            if (!replay || replay.totalTyped > elapsed * 22 + 10) throw new HttpsError("invalid-argument", "Invalid typing speed.");
            record.lastInput = prior;
            record.performance = {
                ...calculateAuthoritativeScore(replay.correctChars, replay.totalTyped, elapsed),
                totalTyped: replay.totalTyped, correctChars: replay.correctChars, incorrectChars: replay.incorrectChars,
                mistakes: replay.mistakes, backspaceCount: replay.backspaceCount,
                progress: 100 * replay.charIndex / round.paragraph.length,
            };
            tx.set(checkpoint.parent.parent.collection("performance").doc(id), {samples: replay.samples});
            tx.set(checkpoint.parent.parent.collection("review").doc(id), {
                instituteId: round.instituteId || null, submittedText: replay.submittedText,
            });
        }
        assertRoundOpen(round, start, end);
        const timeline = old?.timeline || [];
        if (record.performance && record.count !== old?.count) {
            const {score, accuracy, mistakes, wpm} = record.performance;
            record.timeline = [...timeline, {time:(now-start)/1000,score,accuracy,mistakes,wpm}];
        } else {
            record.timeline = timeline;
        }
        tx.set(checkpoint, record);
        return { accepted: record.count };
    });
});

async function officialStandings(tx, history, results, roster, deadline) {
    const checkpoints = await tx.get(history.collection("checkpoints"));
    const {compareParticipantsOverall} = await import("./competitionRanking.mjs");
    const observed = new Map();
    const changes = new Map();
    const samples = checkpoints.docs.flatMap(doc=>(doc.data().timeline || []).map(point=>({...point,id:doc.id})));
    samples.sort((a,b)=>a.time-b.time);
    for (let index=0; index<samples.length; index++) {
        const point = samples[index];
        observed.set(point.id,point);
        if (samples[index+1]?.time===point.time) continue;
        const ordered = [...observed.values()].sort(compareParticipantsOverall);
        ordered.forEach((row,position)=>{
            const history = changes.get(row.id) || [];
            if (history.at(-1)?.rank !== position+1) {
                history.push({time:point.time,rank:position+1});
                changes.set(row.id,history);
            }
        });
    }
    const verified = new Map(results.filter(d=>d.data().serverVerified === true).map(d=>[d.id,d.data()]));
    const members = new Map(roster);
    const missing = [];
    for (const doc of checkpoints.docs) {
        const data = doc.data();
        members.set(doc.id, data.name);
        if (verified.has(doc.id)) continue;
        const status = deadline - data.lastSeen > 30000 ? "Disconnected" : "Time Up";
        if (data.performance?.totalTyped > 0) {
            verified.set(doc.id, {...data.performance, name:data.name, studentId:data.studentId,
                serverVerified:true, status, lastSeen:data.lastSeen});
        } else {
            missing.push({id:doc.id,name:data.name,status,rank:null,finished:true,serverVerified:false});
        }
    }
    const ranked = await rankVerifiedResults([...verified].map(([id,row])=>({id,data:()=>row})));
    for(const row of ranked) {
        // Store movements separately so the standings document stays compact.
        if (changes.has(row.id)) tx.set(history.collection("performance").doc(row.id),
            { movements: changes.get(row.id) }, {merge:true});
    }
    for (const [id,name] of members) {
        if (!verified.has(id) && !checkpoints.docs.some(d=>d.id===id)) {
            missing.push({id,name,status:"Absent",rank:null,finished:true,serverVerified:false});
        }
    }
    return [...ranked,...missing.sort((a,b)=>a.id.localeCompare(b.id))];
}

exports.submitPlaygroundResult = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    const {
        studentId,
        deviceToken,
        roundStartedAt,
        keystrokes,
        correctCharsClaim,
        totalTypedClaim,
        mistakesClaim,
        backspaceCountClaim,
    } = request.data || {};

    if (typeof studentId !== "string" || !studentId || studentId.includes("/")) {
        throw new HttpsError("invalid-argument", "studentId is required");
    }

    if (request.auth?.uid !== "student_" + studentId || !deviceToken) {
        throw new HttpsError("permission-denied", "Sign in with your active student session.");
    }

    // 1. Verify student identity and active session
    const sessionSnap = await db.collection("student_sessions").doc(studentId).get();
    if (!sessionSnap.exists) {
        throw new HttpsError("unauthenticated", "No active session found for student. Please log in.");
    }
    const sessionData = sessionSnap.data();
    if (!deviceToken || sessionData.deviceToken !== deviceToken) {
        throw new HttpsError("permission-denied", "Session invalid or logged in from another device.");
    }

    // 2. Load active competition settings
    const settingsSnap = await db.collection("settings").doc("playground").get();
    if (!settingsSnap.exists) {
        throw new HttpsError("failed-precondition", "Playground competition settings not configured.");
    }
    const settings = settingsSnap.data();
    assertSelected(settings, studentId, sessionData);
    const paragraph = settings.paragraph || "";
    const totalDuration = Number(settings.duration) || 60;
    const startedAtMs = settings.startedAt ? new Date(settings.startedAt).getTime() : Date.now() - (totalDuration * 1000);

    const now = Date.now();
    if (!settings.roundStartedAt) throw new HttpsError("failed-precondition", "Start a server-managed round first.");
    if (settings.roundStartedAt && (roundStartedAt !== settings.roundStartedAt || now < startedAtMs ||
        now >= Date.parse(settings.endsAt) || !Array.isArray(keystrokes) ||
        !keystrokes.length || keystrokes.length > 20000)) {
        throw new HttpsError("failed-precondition", "This round is not accepting this result.");
    }
    const elapsedSeconds = Math.min(totalDuration, Math.max(0.1, (now - startedAtMs) / 1000));

    // 3. Server Authoritative Validation & Anti-Cheat 2.0 Assessment
    let verifiedSamples = [];
    let submittedText = "";
    let finalCorrectChars = Number(correctCharsClaim) || 0;
    let finalTotalTyped = Number(totalTypedClaim) || finalCorrectChars;
    let finalMistakes = Number(mistakesClaim) || 0;
    let finalBackspaces = Number(backspaceCountClaim) || 0;

    const antiCheatFlags = [];
    let riskScore = 0;

    // Merge any client-detected telemetry flags (e.g. paste, copy, tab switch)
    if (Array.isArray(request.data?.clientFlags)) {
        for (const cf of request.data.clientFlags) {
            if (cf && cf.type) {
                antiCheatFlags.push({
                    type: cf.type,
                    severity: cf.severity || "LOW",
                    timestamp: cf.timestamp || Date.now(),
                    details: cf.details || "Client behavioral telemetry event",
                });
                if (cf.type === "PASTE_ATTEMPT") riskScore += 15;
                else if (cf.type === "TAB_SWITCH") riskScore += 15;
                else if (cf.type === "FOCUS_LOSS") riskScore += 8;
            }
        }
    }

    // If client supplied detailed keystrokes, replay them authoritatively and inspect rhythm
    if (Array.isArray(keystrokes) && keystrokes.length > 0) {
        const replayed = replayKeystrokes(paragraph, keystrokes, startedAtMs, totalDuration);
        if (!replayed && settings.roundStartedAt) throw new HttpsError("invalid-argument", "Invalid replay.");
        if (replayed) {
            verifiedSamples = replayed.samples;
            submittedText = replayed.submittedText;
            finalCorrectChars = replayed.correctChars;
            finalTotalTyped = replayed.totalTyped;
            finalMistakes = replayed.mistakes;
            finalBackspaces = replayed.backspaceCount;
        }

        // Keystroke intervals check
        const intervals = [];
        let impossibleIntervals = 0;
        for (let i = 1; i < keystrokes.length; i++) {
            const dt = keystrokes[i].timestamp - keystrokes[i - 1].timestamp;
            if (dt >= 0) {
                intervals.push(dt);
                if (dt < 15) impossibleIntervals++;
            }
        }

        if (impossibleIntervals >= 3) {
            antiCheatFlags.push({
                type: "IMPOSSIBLE_INTERVAL",
                severity: "HIGH",
                timestamp: Date.now(),
                details: `${impossibleIntervals} keystrokes had interval < 15ms`,
            });
            riskScore += 30;
        }

        if (intervals.length >= 15) {
            const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
            const variance = intervals.reduce((sum, val) => sum + Math.pow(val - avg, 2), 0) / intervals.length;
            const stdDev = Math.sqrt(variance);
            if (stdDev < 8 && avg < 150) {
                antiCheatFlags.push({
                    type: "ROBOTIC_RHYTHM",
                    severity: "HIGH",
                    timestamp: Date.now(),
                    details: `Robotic uniform interval (StdDev: ${stdDev.toFixed(1)}ms, Avg: ${avg.toFixed(1)}ms)`,
                });
                riskScore += 25;
            }
        }
    }

    // Sanitize bounds against actual text
    finalCorrectChars = Math.min(paragraph.length, Math.max(0, finalCorrectChars));
    finalTotalTyped = Math.max(finalCorrectChars, finalTotalTyped);

    // Compute verified scores (ignoring any manipulated client scores)
    const { wpm, accuracy, score } = calculateAuthoritativeScore(finalCorrectChars, finalTotalTyped, elapsedSeconds);
    const progress = paragraph.length > 0 ? Math.min(100, Math.round((finalCorrectChars / paragraph.length) * 100)) : 100;

    if (wpm > 200) {
        antiCheatFlags.push({
            type: "SUSPICIOUS_SPEED",
            severity: "HIGH",
            timestamp: Date.now(),
            details: `Calculated speed ${wpm} WPM exceeds 200 WPM threshold`,
        });
        riskScore += 25;
    }

    const finalRiskScore = Math.min(100, riskScore);
    let severity = "LOW";
    if (finalRiskScore >= 75) severity = "CRITICAL";
    else if (finalRiskScore >= 50) severity = "HIGH";
    else if (finalRiskScore >= 25) severity = "MEDIUM";

    const authoritativeResult = {
        roundStartedAt: settings.roundStartedAt || null,
        name: sessionData.studentName || "Student",
        studentId: sessionData.studentId || studentId,
        instituteId: sessionData.instituteId || "",
        batch: sessionData.batch || "",
        wpm,
        accuracy,
        score,
        mistakes: finalMistakes,
        backspaceCount: finalBackspaces,
        totalTyped: finalTotalTyped,
        correctChars: finalCorrectChars,
        progress,
        finished: true,
        finishedAt: new Date().toISOString(),
        serverVerified: true,
        antiCheatRiskScore: finalRiskScore,
        antiCheatSeverity: severity,
        antiCheatFlags,
        reviewStatus: finalRiskScore >= 50 ? "pending_review" : "auto_cleared",
        updatedAt: FieldValue.serverTimestamp(),
    };

    // 4. Save to playground_participants
    const participantRef = db.collection("playground_participants").doc(studentId);
    const savedResult = await db.runTransaction(async transaction => {
        const [currentRound, previous] = await Promise.all([
            transaction.get(settingsSnap.ref),
            transaction.get(participantRef),
        ]);
        if (settings.roundStartedAt) {
            assertRoundOpen(currentRound.data(),startedAtMs,Date.parse(settings.endsAt));
            const lease = await transaction.get(db.collection("competition_history").doc("playground_" + settings.roundStartedAt)
                .collection("checkpoints").doc(studentId));
            if (lease.exists && lease.data().sessionId !== request.data.sessionId) {
                throw new HttpsError("permission-denied","Session ownership changed.");
            }
        }
        if (currentRound.data()?.finalizedAt || currentRound.data()?.startedAt !== settings.startedAt) {
            throw new HttpsError("failed-precondition", "The round changed before the result was saved.");
        }
        if (settings.roundStartedAt && previous.data()?.roundStartedAt === settings.roundStartedAt &&
            previous.data()?.serverVerified === true) return previous.data();
        if (settings.roundStartedAt && verifiedSamples.length) {
            const history = db.collection("competition_history").doc("playground_" + settings.roundStartedAt);
            transaction.set(history.collection("performance").doc(participantRef.id), { samples: verifiedSamples });
            transaction.set(history.collection("review").doc(participantRef.id), {
                instituteId: settings.instituteId || null, submittedText,
            });
        }
        transaction.set(participantRef, authoritativeResult, { merge: true });
        return authoritativeResult;
    });

    return {
        success: true,
        verifiedResult: savedResult,
    };
});

exports.submitCompetitionResult = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in before submitting competition results.");
    const competitionId = typeof request.data?.competitionId === "string" ? request.data.competitionId.trim() : "";
    const keystrokes = request.data?.keystrokes;
    if (!competitionId || competitionId.includes("/") || !Array.isArray(keystrokes) || keystrokes.length > 10000) {
        throw new HttpsError("invalid-argument", "Competition and typing data are required.");
    }

    const competitionRef = db.collection("competitions").doc(competitionId);
    const competitionSnapshot = await competitionRef.get();
    if (!competitionSnapshot.exists) throw new HttpsError("not-found", "Competition not found.");
    const competition = competitionSnapshot.data();
    if (!["active", "ended"].includes(competition.status)) {
        throw new HttpsError("failed-precondition", "This competition is not accepting final results.");
    }
    const startTime = competition.startTime;
    const startedAtMs = startTime && typeof startTime.toMillis === "function"
        ? startTime.toMillis()
        : new Date(startTime).getTime();
    const duration = Number(competition.duration);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(duration) || duration <= 0) {
        throw new HttpsError("failed-precondition", "Competition timing is unavailable.");
    }
    const endsAt = competition.endsAt?.toMillis?.() ?? (startedAtMs + duration * 1000);
    const receivedAt = Date.now();
    if (receivedAt < startedAtMs || receivedAt >= endsAt) {
        throw new HttpsError("failed-precondition", "This competition is outside its submission window.");
    }
    const paragraph = typeof competition.paragraph === "string" ? competition.paragraph : "";
    if (!paragraph) throw new HttpsError("failed-precondition", "Competition passage is unavailable.");

    const replayed = replayKeystrokes(paragraph, keystrokes, startedAtMs, Math.min(duration, (endsAt - startedAtMs) / 1000));
    if (!replayed?.totalTyped) throw new HttpsError("invalid-argument","No eligible input.");
    const elapsed = Math.min(duration, Math.max(0.1, (Date.now() - startedAtMs) / 1000));
    const { wpm, accuracy, score } = calculateAuthoritativeScore(replayed.correctChars, replayed.totalTyped, elapsed);
    const participantRef = competitionRef.collection("participants").doc(request.auth.uid);
    const result = {
        name: request.auth.token.name || "Participant",
        wpm,
        accuracy,
        score,
        totalKeystrokes: replayed.totalTyped,
        correctChars: replayed.correctChars,
        incorrectChars: replayed.incorrectChars,
        mistakes: replayed.mistakes,
        backspaceCount: replayed.backspaceCount,
        progress: paragraph.length ? Math.min(100, Math.round((replayed.correctChars / paragraph.length) * 100)) : 0,
        finished: true,
        completedAt: FieldValue.serverTimestamp(),
        serverVerified: true,
    };

    const savedResult = await db.runTransaction(async transaction => {
        const currentCompetition = await transaction.get(competitionRef);
        assertRoundOpen(currentCompetition.data() || {}, startedAtMs, endsAt);
        await confirmedEnrollment(transaction, competition, request.auth.uid);
        if (!currentCompetition.exists || !["active", "ended"].includes(currentCompetition.data().status) ||
            currentCompetition.data().finalizedAt || currentCompetition.data().eventId !== competition.eventId) {
            throw new HttpsError("failed-precondition", "Competition state changed before results were saved.");
        }
        const previous = await transaction.get(participantRef);
        const lease = await transaction.get(db.collection("competition_history").doc("event_" + competitionRef.id)
            .collection("checkpoints").doc(participantRef.id));
        if (lease.exists && lease.data().sessionId !== request.data.sessionId) {
            throw new HttpsError("permission-denied","Session ownership changed.");
        }
        if (previous.data()?.serverVerified === true) return previous.data();
        if (competition.eventId && replayed.samples?.length) {
            const history = db.collection("competition_history").doc("event_" + competitionRef.id);
            transaction.set(history.collection("performance").doc(participantRef.id), { samples: replayed.samples });
            transaction.set(history.collection("review").doc(participantRef.id), {
                instituteId: competition.instituteId || null, submittedText: replayed.submittedText,
            });
        }
        transaction.set(participantRef, result, { merge: true });
        return result;
    });
    return {
        success: true,
        wpm: savedResult.wpm,
        accuracy: savedResult.accuracy,
        score: savedResult.score,
        progress: savedResult.progress,
        finished: true,
        serverVerified: true,
    };
});

exports.reviewParticipantAntiCheat = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required");
    const callerToken = request.auth.token;
    if (callerToken.role !== "admin" && callerToken.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Only administrators can perform Anti-Cheat reviews");
    }

    const { participantId, decision, reviewNote } = request.data || {};
    if (!participantId || (decision !== "verified" && decision !== "disqualified")) {
        throw new HttpsError("invalid-argument", "participantId and valid decision ('verified' | 'disqualified') required");
    }

    const partRef = db.collection("playground_participants").doc(participantId);
    const snap = await partRef.get();
    if (!snap.exists) throw new HttpsError("not-found", "Participant not found");

    const updates = {
        reviewStatus: decision,
        reviewedBy: request.auth.uid,
        reviewedAt: FieldValue.serverTimestamp(),
        reviewNote: reviewNote || "",
    };

    if (decision === "disqualified") {
        updates.disqualified = true;
        updates.score = 0; // zero out score on authoritative disqualification
    } else {
        updates.disqualified = false;
    }

    await partRef.update(updates);

    // Audit log
    await db.collection("adminLogs").add({
        action: decision === "disqualified" ? "DISQUALIFY_PARTICIPANT" : "VERIFY_PARTICIPANT",
        adminUid: request.auth.uid,
        targetParticipantId: participantId,
        reviewNote: reviewNote || "",
        timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, message: `Participant marked as ${decision}` };
});

/**
 * Review missing event references without returning participant contact details.
 * A missing event is a review finding because the registration may be legitimate.
 */
exports.scanEventData = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (request.auth?.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Super administrator access is required.");
    }

    const cursor = request.data?.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 1500 || cursor.includes("/"))) {
        throw new HttpsError("invalid-argument", "Invalid scan cursor.");
    }

    const pageSize = 100;
    const registrations = db.collection("event_enrollments").orderBy("__name__");
    const snapshot = await (cursor ? registrations.startAfter(cursor) : registrations).limit(pageSize + 1).get();
    const page = snapshot.docs.slice(0, pageSize);
    const validEventId = id => typeof id === "string" && id.length > 0 && id.length <= 1500 && !id.includes("/");
    const eventIds = [...new Set(page.map(item => item.data().eventId).filter(validEventId))];
    const events = eventIds.length ? await db.getAll(...eventIds.map(id => db.collection("events").doc(id))) : [];
    const existing = new Set(events.filter(event => event.exists).map(event => event.id));
    const findings = page.flatMap(registration => {
        const { eventId } = registration.data();
        if (!validEventId(eventId)) {
            return [{ id: registration.id, reason: "Invalid event reference" }];
        }
        if (!existing.has(eventId)) {
            return [{ id: registration.id, eventId, reason: "Referenced event is missing" }];
        }
        return [];
    });

    const historySnapshot = await db.collection("adminLogs").orderBy("timestamp", "desc").limit(20).get();
    return {
        findings,
        scanned: page.length,
        nextCursor: snapshot.size > pageSize ? page.at(-1).id : null,
        history: historySnapshot.docs.map(log => ({ id: log.id, ...log.data() }))
            .filter(log => log.action === "CLEAN_VERIFIED_EVENT_GHOSTS").slice(0, 5),
    };
});

exports.cleanVerifiedEventGhosts = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (request.auth?.token.role !== "superadmin") {
        throw new HttpsError("permission-denied", "Super administrator access is required.");
    }
    const ids = request.data?.registrationIds;
    const reason = typeof request.data?.reason === "string" ? request.data.reason.trim() : "";
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !reason || reason.length > 300 ||
        ids.some(id => typeof id !== "string" || !id || id.includes("/") || id.length > 1500)) {
        throw new HttpsError("invalid-argument", "Select up to 100 records and provide a cleanup reason.");
    }

    const uniqueIds = [...new Set(ids)];
    const registrations = uniqueIds.map(id => db.collection("event_enrollments").doc(id));
    const verified = await Promise.all(registrations.map(async ref => {
        const registration = await ref.get();
        if (!registration.exists) return null;
        const eventId = registration.data().eventId;
        if (typeof eventId !== "string" || !eventId || eventId.includes("/") || eventId.length > 1500) return null;
        const event = await db.collection("events").doc(eventId).get();
        return event.exists ? null : { ref, eventId };
    }));
    const verifiedRecords = verified.filter(Boolean);
    if (!verifiedRecords.length) return { deletedCount: 0, deletedIds: [] };

    const cleanupId = db.collection("adminLogs").doc().id;
    const cleanupRef = db.collection("adminLogs").doc(cleanupId);
    await db.runTransaction(async transaction => {
        const currentRecords = await Promise.all(verifiedRecords.map(record => transaction.get(record.ref)));
        const currentEvents = await Promise.all(verifiedRecords.map(record =>
            transaction.get(db.collection("events").doc(record.eventId))
        ));
        const safe = verifiedRecords.filter((record, index) =>
            currentRecords[index].exists && currentRecords[index].data().eventId === record.eventId && !currentEvents[index].exists
        );
        for (const record of safe) transaction.delete(record.ref);
        transaction.create(cleanupRef, {
            action: "CLEAN_VERIFIED_EVENT_GHOSTS",
            actorUid: request.auth.uid,
            reason,
            deletedCount: safe.length,
            deletedIds: safe.map(record => record.ref.id),
            timestamp: new Date().toISOString(),
        });
    });
    const log = await cleanupRef.get();
    return { deletedCount: log.data()?.deletedCount || 0, deletedIds: log.data()?.deletedIds || [] };
});

exports.registerForEvent = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    const data = request.data || {};
    const eventId = typeof data.eventId === "string" ? data.eventId.trim() : "";
    const name = typeof data.name === "string" ? data.name.trim() : "";
    const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
    const rawPhone = typeof data.phone === "string" ? data.phone.trim() : "";
    const digitsOnly = rawPhone.replace(/\D/g, "");
    const phone = digitsOnly.length === 12 && digitsOnly.startsWith("91")
        ? digitsOnly.slice(2)
        : (digitsOnly.length === 11 && digitsOnly.startsWith("0") ? digitsOnly.slice(1) : digitsOnly);
    const address = typeof data.address === "string" ? data.address.trim() : "";
    const village = typeof data.village === "string" ? data.village.trim() : "";
    const district = typeof data.district === "string" ? data.district.trim() : "";
    const rawTargetWpm = data.targetWpm;
    const targetWpm = (rawTargetWpm === "" || rawTargetWpm === null || rawTargetWpm === undefined)
        ? null
        : Math.round(Number(rawTargetWpm));
    const requestedStudentId = typeof data.studentId === "string"
        ? data.studentId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "")
        : "";
    const paymentMethod = typeof data.paymentMethod === "string" ? data.paymentMethod : "free";
    const orderId = typeof data.orderId === "string" ? data.orderId.trim() : "";
    const utrNumber = typeof data.utrNumber === "string" ? data.utrNumber.trim() : "";
    const screenshotUrl = typeof data.screenshotUrl === "string" ? data.screenshotUrl : "";

    if (!eventId || eventId.includes("/") || eventId.length > 1500 || name.length < 2 || name.length > 100 ||
        (!email && !phone) || email.length > 254 || rawPhone.length > 32 || requestedStudentId.length > 100 ||
        address.length > 240 || village.length > 100 || district.length > 100 ||
        (targetWpm !== null && (!Number.isFinite(targetWpm) || targetWpm < 10 || targetWpm > 250)) ||
        utrNumber.length > 80 || screenshotUrl.length > 650000) {
        throw new HttpsError("invalid-argument", "Enter valid participant details and contact info.");
    }

    // Resolve existing student or auto-generate a guaranteed-unique Student ID (STUYYXXXXX)
    let existingStudentSnap = null;
    if (requestedStudentId) {
        const byField = await db.collection("students").where("studentId", "==", requestedStudentId).limit(1).get();
        if (!byField.empty) {
            existingStudentSnap = byField.docs[0];
        } else {
            const byDoc = await db.collection("students").doc(requestedStudentId).get();
            if (byDoc.exists) existingStudentSnap = byDoc;
        }
    }

    let isNewStudent = !existingStudentSnap;
    let assignedStudentId = existingStudentSnap
        ? (existingStudentSnap.data().studentId || existingStudentSnap.id)
        : requestedStudentId;

    if (isNewStudent && !assignedStudentId) {
        const yy = String(new Date().getFullYear()).slice(-2);
        for (let attempt = 0; attempt < 20; attempt++) {
            const candidate = `STU${yy}${randomInt(10000, 100000)}`;
            const [byField, byDoc] = await Promise.all([
                db.collection("students").where("studentId", "==", candidate).limit(1).get(),
                db.collection("students").doc(candidate).get(),
            ]);
            if (byField.empty && !byDoc.exists) {
                assignedStudentId = candidate;
                break;
            }
        }
        if (!assignedStudentId) {
            throw new HttpsError("internal", "Could not allocate a unique Student ID. Please retry.");
        }
    }

    const passwordSalt = isNewStudent && phone ? randomBytes(16) : null;
    const passwordHash = passwordSalt
        ? pbkdf2Sync(phone, passwordSalt, 10000, 32, "sha256").toString("hex")
        : null;
    const studentId = assignedStudentId;

    const eventRef = db.collection("events").doc(eventId);
    const eventSnapshot = await eventRef.get();
    if (!eventSnapshot.exists) throw new HttpsError("not-found", "This event is unavailable.");
    const event = eventSnapshot.data();
    const deadline = event.registrationDeadline ? new Date(event.registrationDeadline).getTime() : null;
    const opensAt = event.registrationOpenAt ? new Date(event.registrationOpenAt).getTime() : null;
    const eventStatus = event.status || (event.published ? "published" : "draft");
    if (event.published !== true || event.visibility === "private" ||
        !["published", "registration_open"].includes(eventStatus) ||
        (event.registrationDeadline && !Number.isFinite(deadline)) ||
        (event.registrationOpenAt && !Number.isFinite(opensAt)) ||
        (Number.isFinite(opensAt) && Date.now() < opensAt) ||
        (Number.isFinite(deadline) && Date.now() > deadline)) {
        throw new HttpsError("failed-precondition", "Registration is closed for this event.");
    }

    const fee = Math.max(0, Number(event.entryFee) || 0);
    let paymentStatus = "paid";
    let status = "confirmed";
    let verifiedPaymentRef = null;
    if (fee > 0 && paymentMethod === "razorpay") {
        if (!orderId) throw new HttpsError("failed-precondition", "A verified payment is required.");
        const paymentRef = event.instituteId
            ? db.collection("institutes").doc(event.instituteId).collection("payments").doc(orderId)
            : db.collection("payments").doc(orderId);
        const payment = await paymentRef.get();
        const paymentData = payment.data() || {};
        if (!payment.exists || paymentData.status !== "success" || Number(paymentData.amount) !== fee ||
            paymentData.metadata?.eventId !== eventId) {
            throw new HttpsError("failed-precondition", "The payment could not be verified for this event.");
        }
        verifiedPaymentRef = paymentRef;
    } else if (fee > 0 && paymentMethod === "manual_upi") {
        if (!utrNumber && !screenshotUrl) throw new HttpsError("invalid-argument", "Add a payment reference or screenshot.");
        paymentStatus = "pending_verification";
        status = "pending_verification";
    } else if (fee > 0) {
        throw new HttpsError("failed-precondition", "Select a valid payment method for this event.");
    } else if (paymentMethod !== "free") {
        throw new HttpsError("invalid-argument", "This event does not require payment.");
    }

    const ownerUid = request.auth?.uid || null;
    const duplicateKey = ownerUid || studentId || email || phone;
    const registrationId = createHash("sha256").update(`${eventId}:${duplicateKey.toLowerCase()}`).digest("hex");
    const registrationRef = db.collection("event_enrollments").doc(registrationId);
    const registrationQuery = db.collection("event_enrollments").where("eventId", "==", eventId);
    const now = new Date().toISOString();
    const result = await db.runTransaction(async transaction => {
        const currentEvent = await transaction.get(eventRef);
        const current = currentEvent.data() || {};
        const currentDeadline = current.registrationDeadline ? new Date(current.registrationDeadline).getTime() : null;
        const currentOpensAt = current.registrationOpenAt ? new Date(current.registrationOpenAt).getTime() : null;
        const currentStatus = current.status || (current.published ? "published" : "draft");
        if (!currentEvent.exists || current.published !== true || current.visibility === "private" ||
            Math.max(0, Number(current.entryFee) || 0) !== fee ||
            !["published", "registration_open"].includes(currentStatus) ||
            (current.registrationDeadline && !Number.isFinite(currentDeadline)) ||
            (current.registrationOpenAt && !Number.isFinite(currentOpensAt)) ||
            (Number.isFinite(currentOpensAt) && Date.now() < currentOpensAt) ||
            (Number.isFinite(currentDeadline) && Date.now() > currentDeadline)) {
            throw new HttpsError("failed-precondition", "Registration is closed for this event.");
        }
        const existing = await transaction.get(registrationRef);
        const payment = verifiedPaymentRef ? await transaction.get(verifiedPaymentRef) : null;
        if (existing.exists) throw new HttpsError("already-exists", "You are already registered for this event.");
        if (verifiedPaymentRef && (!payment?.exists || payment.data().status !== "success" ||
            Number(payment.data().amount) !== fee || payment.data().metadata?.eventId !== eventId ||
            payment.data().eventEnrollmentId)) {
            throw new HttpsError("failed-precondition", "This payment has already been used or is no longer valid.");
        }
        const registrations = await transaction.get(registrationQuery);
        if (ownerUid && registrations.docs.some(d=>d.data().ownerUid===ownerUid &&
            !["cancelled","rejected","refunded"].includes(d.data().status))) {
            throw new HttpsError("already-exists", "Already enrolled.");
        }
        const activeCount = registrations.docs.filter(item =>
            !["cancelled", "rejected", "refunded"].includes(item.data().status)
        ).length;
        const maxParticipants = Number(current.maxParticipants) || 0;
        if (maxParticipants > 0 && activeCount >= maxParticipants) {
            throw new HttpsError("resource-exhausted", "This event has reached capacity.");
        }

        const studentDocRef = isNewStudent ? db.collection("students").doc(studentId) : existingStudentSnap.ref;
        const publicStudentRef = db.collection("public_students").doc(studentId);
        if (isNewStudent) {
            const existingStu = await transaction.get(studentDocRef);
            if (existingStu.exists) {
                throw new HttpsError("aborted", "Student ID collision detected. Please submit again.");
            }
            const dateObj = new Date();
            transaction.create(studentDocRef, {
                studentId,
                name,
                phone,
                email,
                address,
                village,
                district,
                targetWpm,
                ...(passwordHash && {
                    passwordHash,
                    passwordSalt: passwordSalt.toString("hex"),
                }),
                instituteId: current.instituteId || "",
                competition: current.title || event.title || "",
                batch: "",
                status: "Active",
                source: "event_enrollment",
                wpm: null,
                accuracy: null,
                testsCompleted: 0,
                joinedDate: dateObj.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
                joinedTime: dateObj.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
                createdAt: now,
                updatedAt: now,
            });
            transaction.set(publicStudentRef, {
                name,
                studentId,
                wpm: 0,
                accuracy: 0,
            }, { merge: true });
        }

        transaction.create(registrationRef, {
            eventId,
            eventTitle: current.title || event.title || "Event",
            instituteId: current.instituteId || null,
            ownerUid,
            studentId,
            studentDocId: isNewStudent ? studentId : existingStudentSnap.id,
            isNewStudent,
            name,
            email,
            phone,
            address,
            village,
            district,
            targetWpm,
            amount: fee,
            entryFee: fee,
            paymentMethod,
            paymentStatus,
            status,
            paymentId: typeof data.paymentId === "string" ? data.paymentId : null,
            orderId: orderId || null,
            utrNumber: utrNumber || null,
            screenshotUrl: screenshotUrl || null,
            createdAt: now,
            enrolledAt: now,
        });
        transaction.update(eventRef, { currentParticipants: activeCount + 1, updatedAt: now });
        if (verifiedPaymentRef) transaction.update(verifiedPaymentRef, { eventEnrollmentId: registrationId });
        return {
            registrationId,
            status,
            paymentStatus,
            eventTitle: current.title || event.title || "Event",
            studentId,
            isNewStudent,
            loginReady: Boolean(passwordHash) || !isNewStudent,
        };
    });
    return result;
});

exports.getCompetitionClock = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, () => ({ serverTimeMs: Date.now() }));

exports.startPlaygroundRound = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async request => {
    if (!["admin", "superadmin"].includes(request.auth?.token.role)) {
        throw new HttpsError("permission-denied", "Only administrators can start a round.");
    }
    const { paragraph, duration, delaySeconds, selectedStudentIds, backspaceEnabled, difficulty, prize, batchId } = request.data || {};
    if (typeof paragraph !== "string" || !paragraph.trim() || paragraph.length > 25000 ||
        !Number.isInteger(duration) || duration < 1 || duration > 7200 ||
        !Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 120 ||
        !Array.isArray(selectedStudentIds) || selectedStudentIds.length > 1000 ||
        selectedStudentIds.some(id => typeof id !== "string" || id.length > 1500)) {
        throw new HttpsError("invalid-argument", "Invalid round settings.");
    }
    const ref = db.collection("settings").doc("playground");
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const current = snapshot.data() || {};
        if (current.roundStartedAt && !current.finalizedAt && ["active", "ended"].includes(current.status)) {
            throw new HttpsError("failed-precondition", "Wait for the previous round to finalize.");
        }
        const now = Date.now();
        const previousEndRaw = current.endsAt?.toMillis?.() ?? Date.parse(current.endsAt);
        const previousStartRaw = current.startedAt?.toMillis?.() ?? Date.parse(current.startedAt);
        const previousEnd = Number.isFinite(previousEndRaw)
            ? previousEndRaw
            : (Number.isFinite(previousStartRaw) ? previousStartRaw + Number(current.duration || 0) * 1000 : NaN);
        if (current.status === "active" && Number.isFinite(previousEnd) && previousEnd > now) {
            throw new HttpsError("failed-precondition", "A round is already running.");
        }
        const start = now + delaySeconds * 1000;
        const startedAt = new Date(start).toISOString();
        const endsAt = new Date(start + duration * 1000).toISOString();
        transaction.set(ref, {
            paragraph, duration, selectedStudentIds, startedAt, endsAt,
            instituteId: request.auth.token.instituteId || null,
            finalizedAt: null,
            roundStartedAt: startedAt,
            startDeadlineAt: new Date(start),
            endDeadlineAt: new Date(start + duration * 1000),
            status: "active",
            countdownSeconds: delaySeconds,
            countdownStartedAt: new Date(now).toISOString(),
            backspaceEnabled: backspaceEnabled !== false,
            difficulty: typeof difficulty === "string" ? difficulty : "medium",
            prize: Number.isFinite(prize) ? prize : 0,
            batchId: typeof batchId === "string" ? batchId : "",
        });
        return { startedAt, endsAt };
    });
});

async function rankVerifiedResults(docs) {
    const { compareParticipantsOverall } = await import("./competitionRanking.mjs");
    return docs
        .filter(doc => doc.data().serverVerified === true)
        .map(doc => {
            const result = doc.data();
            return {
                id: doc.id, name: result.name || doc.id, status: result.status || "Submitted", wpm: result.wpm, accuracy: result.accuracy,
                score: result.score, totalTyped: result.totalTyped ?? result.totalKeystrokes ?? 0, mistakes: result.mistakes ?? 0,
                progress: result.progress ?? null, finished: true, finishedAt: result.finishedAt ?? result.completedAt ?? null,
                studentId: result.studentId ?? doc.id, correctChars: result.correctChars ?? null,
                incorrectChars: result.incorrectChars ?? null, backspaceCount: result.backspaceCount ?? null,
                serverVerified: true,
            };
        })
        .sort(compareParticipantsOverall)
        .map((result, index) => ({ ...result, rank: index + 1 }));
}

exports.publishArenaWinners = onCall({ region:"asia-south1", cors: ALLOWED_CORS_ORIGINS }, async request => {
    const historyId = request.data?.historyId;
    const role = request.auth?.token?.role;
    if (!["admin", "superadmin"].includes(role)) {
        throw new HttpsError("permission-denied", "Organizer access required.");
    }
    if (typeof historyId !== "string" || !/^(event_|playground_)[^/]+$/.test(historyId)) {
        throw new HttpsError("invalid-argument", "A canonical competition ID is required.");
    }
    const ref = db.collection("competition_history").doc(historyId);
    return db.runTransaction(async tx => {
        const history = (await tx.get(ref)).data();
        if (!history?.finalizedAt || !Array.isArray(history.participants)) {
            throw new HttpsError("failed-precondition", "Wait for finalized standings.");
        }
        if (role !== "superadmin" && (!history.instituteId ||
            ![request.auth.uid,request.auth.token.instituteId].includes(history.instituteId))) {
            throw new HttpsError("permission-denied", "Only the organizer can publish.");
        }
        if (history.winnerDeclared) return { count:history.publishedCount || 0, alreadyPublished:true };
        const eligible = history.participants.filter(p=>p.serverVerified && !p.disqualified && p.rank>=1);
        const winners = eligible.filter(p=>p.rank<=3);
        if (!winners.length) throw new HttpsError("failed-precondition","No verified winners.");
        const date = new Date().toISOString();
        for(const row of winners) {
            const winnerId = historyId + "_" + row.rank;
            const refWinner = db.collection("winners").doc(winnerId);
            const { name, wpm, accuracy, score, rank } = row;
            tx.create(refWinner, {
                historyId, name, rank, wpm, accuracy, score, studentNameSnapshot:name,
                studentId:row.studentId || row.id,
                competitionTitle:history.title || historyId,
                winnerStatus:"published", winnerPublished:true, date, publishedAt:date,
                totalParticipants:history.participants.length, instituteId:history.instituteId || null,
                duration:history.duration, mistakes:row.mistakes, batchId:history.batchId || "",
                certificateId:"ZT-" + createHash("sha256").update(winnerId).digest("hex").slice(0,16).toUpperCase(),
                certificateStatus:"issued", paymentStatus:"pending",
                prizeAmount:Math.round((history.prize || 0) * [0.5,0.3,0.2][rank-1]),
            });
        }
        tx.update(ref, {winnerDeclared:true,publishedCount:winners.length,
            publishedAt:FieldValue.serverTimestamp(),publishedBy:request.auth.uid});
        tx.create(ref.collection("audit").doc("winners"),{
            actor:request.auth.uid, at:FieldValue.serverTimestamp(), ids:winners.map(p=>p.id),
        });
        return {count:winners.length,alreadyPublished:false};
    });
});

exports.finalizeExpiredPlayground = onSchedule({ schedule: "every 1 minutes", retryCount: 3, minBackoffSeconds: 10, region: "asia-south1" }, async () => {
    const settingsRef = db.collection("settings").doc("playground");
    await db.runTransaction(async transaction => {
        const settings = (await transaction.get(settingsRef)).data();
        if (!settings?.roundStartedAt || settings.finalizedAt || !["active", "ended"].includes(settings.status) ||
            !Number.isFinite(Date.parse(settings.endsAt)) || Date.now() < Date.parse(settings.endsAt) + 15000) return;

        const historyRef = db.collection("competition_history").doc("playground_" + settings.roundStartedAt);
        const history = await transaction.get(historyRef);
        const results = await transaction.get(db.collection("playground_participants").where("roundStartedAt", "==", settings.roundStartedAt));
        if (!history.exists) {
            const roster = (settings.selectedStudentIds || []).map(id => [id,id]);
            const standings = await officialStandings(transaction, historyRef, results.docs, roster, Date.parse(settings.endsAt));
            transaction.create(historyRef, {
                source: "playground",
                registrationCount: Math.max(standings.length, results.size),
                prize: settings.prize || 0,
                instituteId: settings.instituteId || null,
                batchId: settings.batchId || "",
                startedAt: settings.startedAt,
                endedAt: settings.endsAt,
                finalizedAt: FieldValue.serverTimestamp(),
                duration: settings.duration,
                participants: standings,
                winnerDeclared: false,
            });
        }
        transaction.update(settingsRef, { status: "ended", finalizedAt: FieldValue.serverTimestamp() });
    });
});

/**
 * Secure, idempotent permanent event deletion with resumable batched cleanup.
 * Blocks deletion of live events (requires cancellation first).
 * Never deletes unrelated users, passages, or other events' records.
 */
exports.deleteEvent = onCall({ region: "asia-south1", cors: ALLOWED_CORS_ORIGINS }, async (request) => {
    if (!["admin", "superadmin"].includes(request.auth?.token.role)) {
        throw new HttpsError("permission-denied", "Only administrators can delete events.");
    }

    const eventId = typeof request.data?.eventId === "string" ? request.data.eventId.trim() : "";
    const forceDelete = request.data?.forceDelete === true;
    const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 300) : "";

    if (!eventId || eventId.includes("/") || eventId.length > 1500) {
        throw new HttpsError("invalid-argument", "Invalid event ID.");
    }

    const eventRef = db.collection("events").doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) {
        return { deleted: false, alreadyDeleted: true, eventId, deletedRegistrations: 0, deletedParticipants: 0, deletedHistory: 0 };
    }

    const eventData = eventSnap.data() || {};
    if (eventData.status === "live") {
        throw new HttpsError("failed-precondition", "Live events cannot be permanently deleted. Cancel the event first.");
    }

    const registrationsSnap = await db.collection("event_enrollments").where("eventId", "==", eventId).get();
    if (!registrationsSnap.empty && !forceDelete) {
        throw new HttpsError(
            "failed-precondition",
            `This event has ${registrationsSnap.size} registration(s). Archive it to preserve records, or confirm permanent deletion with dependent record cleanup.`,
            { registrationCount: registrationsSnap.size }
        );
    }

    const deleteRefsInBatches = async (refs) => {
        let deleted = 0;
        for (let i = 0; i < refs.length; i += 400) {
            const batch = db.batch();
            const chunk = refs.slice(i, i + 400);
            for (const ref of chunk) batch.delete(ref);
            await batch.commit();
            deleted += chunk.length;
        }
        return deleted;
    };

    const deletedRegistrations = await deleteRefsInBatches(registrationsSnap.docs.map(d => d.ref));

    let deletedParticipants = 0;
    let deletedHistory = 0;
    if (eventData.competitionId && typeof eventData.competitionId === "string" && !eventData.competitionId.includes("/")) {
        const compRef = db.collection("competitions").doc(eventData.competitionId);
        const compSnap = await compRef.get();
        if (compSnap.exists && compSnap.data()?.eventId === eventId) {
            const partSnap = await compRef.collection("participants").get();
            deletedParticipants = await deleteRefsInBatches(partSnap.docs.map(d => d.ref));
            await compRef.delete();
        }
        const historyRef = db.collection("competition_history").doc("event_" + eventData.competitionId);
        const historySnap = await historyRef.get();
        if (historySnap.exists) {
            await historyRef.delete();
            deletedHistory = 1;
        }
    }

    await eventRef.delete();

    await db.collection("adminLogs").add({
        action: "DELETE_EVENT",
        actorUid: request.auth.uid,
        eventId,
        eventTitle: eventData.title || "",
        reason: reason || "Permanent admin deletion",
        deletedRegistrations,
        deletedParticipants,
        deletedHistory,
        deletedCount: 1 + deletedRegistrations + deletedParticipants + deletedHistory,
        timestamp: new Date().toISOString(),
    });

    return {
        deleted: true,
        eventId,
        deletedRegistrations,
        deletedParticipants,
        deletedHistory,
        deletedCount: 1 + deletedRegistrations + deletedParticipants + deletedHistory,
    };
});

/**
 * Automated, idempotent event registration lifecycle transitions.
 */
exports.transitionScheduledEvents = onSchedule({ schedule: "every 1 minutes", retryCount: 3, minBackoffSeconds: 10, region: "asia-south1" }, async () => {
    const nowMs = Date.now();
    const candidates = await db.collection("events")
        .where("status", "in", ["published", "registration_open", "scheduled"])
        .get();

    for (const docSnap of candidates.docs) {
        const data = docSnap.data() || {};
        if (!data.published) continue;
        const opensAt = data.registrationOpenAt ? Date.parse(data.registrationOpenAt) : NaN;
        const closesAt = data.registrationDeadline ? Date.parse(data.registrationDeadline) : NaN;

        let nextStatus = null;
        if (Number.isFinite(closesAt) && nowMs >= closesAt && data.status !== "registration_closed") {
            nextStatus = "registration_closed";
        } else if (Number.isFinite(opensAt) && nowMs >= opensAt && data.status === "published") {
            nextStatus = "registration_open";
        }

        if (nextStatus) {
            await db.runTransaction(async transaction => {
                const fresh = await transaction.get(docSnap.ref);
                if (!fresh.exists) return;
                const current = fresh.data() || {};
                if (current.status !== data.status) return;
                transaction.update(docSnap.ref, {
                    status: nextStatus,
                    updatedAt: new Date().toISOString(),
                });
            });
        }
    }
});

exports.finalizeExpiredEvents = onSchedule({ schedule: "every 1 minutes", retryCount: 3, minBackoffSeconds: 10, region: "asia-south1" }, async () => {
    const candidates = await db.collection("competitions")
        .where("status", "in", ["active", "ended"]).get();
    for (const candidate of candidates.docs) {
        const candidateData = candidate.data();
        if (!candidateData.eventId || candidateData.finalizedAt) continue;
        await db.runTransaction(async transaction => {
            const snapshot = await transaction.get(candidate.ref);
            const competition = snapshot.data();
            if (!competition?.eventId || competition.finalizedAt || !["active", "ended"].includes(competition.status)) return;
            const start = competition.startTime?.toMillis?.() ?? Date.parse(competition.startTime);
            const duration = Number(competition.duration);
            if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return;
            const deadline = competition.endsAt?.toMillis?.() ?? (start + duration * 1000);
            if (Date.now() < deadline + 15000) return;
            const eventRef = db.collection("events").doc(competition.eventId);
            const historyRef = db.collection("competition_history").doc("event_" + candidate.id);
            const [event, history, participants] = await Promise.all([
                transaction.get(eventRef),
                transaction.get(historyRef),
                transaction.get(candidate.ref.collection("participants")),
            ]);
            if (!history.exists) {
                const entries = await transaction.get(db.collection("event_enrollments").where("eventId","==",competition.eventId));
                const roster = entries.docs.filter(d=>d.data().status==="confirmed").map(d=>[participantKey(d.data()) || d.id,d.data().name || d.id]);
                transaction.create(historyRef, {
                    source: "event", competitionId: candidate.id, instituteId: competition.instituteId || null,
                    startedAt: new Date(start).toISOString(), endedAt: new Date(deadline).toISOString(), duration,
                    registrationCount: roster.length || participants.size,
                    participants: await officialStandings(transaction, historyRef, participants.docs, roster, deadline),
                    finalizedAt: FieldValue.serverTimestamp(),
                });
            }
            transaction.update(candidate.ref, {
                status: "completed", endsAt: new Date(deadline), finalizedAt: FieldValue.serverTimestamp(),
            });
            if (event.data()?.competitionId === candidate.id && event.data().status === "live") {
                transaction.update(eventRef, { status: "completed", endedAt: new Date(deadline) });
            }
        });
    }
});

// ═══════════════════════════════════════════════════════════
// Smart Competitor Groups & Dynamic Matchmaking Functions
// ═══════════════════════════════════════════════════════════
const { registerSmartGroupFunctions } = require("./smartGroupsFunctions");
Object.assign(exports, registerSmartGroupFunctions({ db, ALLOWED_CORS_ORIGINS }));

// ═══════════════════════════════════════════════════════════
// Advanced Tournament, Team Battle & Championship Functions
// ═══════════════════════════════════════════════════════════
const { registerTournamentFunctions } = require("./tournamentFunctions");
Object.assign(exports, registerTournamentFunctions({ db, ALLOWED_CORS_ORIGINS }));
