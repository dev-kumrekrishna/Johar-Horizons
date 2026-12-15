
import { auth, db } from "./config.js";


import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    GoogleAuthProvider,
    signInWithPopup
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const AUTH_API_URL = "https://jh-auth-api.dev-kumrekrishna.workers.dev";

document.addEventListener("DOMContentLoaded", () => {

    const loginForm = document.getElementById("login-form");
    const signupForm = document.getElementById("signup-form");
    const otpForm = document.getElementById("otp-form");

    const signupFields = document.getElementById("signup-fields");
    const otpSection = document.getElementById("otp-section");

    const otpEmailText = document.getElementById("otp-email-text");
    const otpInput = document.getElementById("signup-otp");

    const resendButton = document.getElementById("resend-otp");
    const backSignupButton = document.getElementById("back-to-signup");

    // ================= GOOGLE LOGIN =================

    const googleButton = document.getElementById("google-login-btn");

    if (googleButton) {
        googleButton.addEventListener("click", async () => {

            const originalHTML = googleButton.innerHTML;

            googleButton.disabled = true;
            googleButton.innerHTML =
                '<i class="ri-loader-4-line ri-spin"></i> Connecting...';

            try {
                const provider = new GoogleAuthProvider();

                provider.setCustomParameters({
                    prompt: "select_account"
                });

                const result = await signInWithPopup(auth, provider);
                const user = result.user;

                // Check whether this user's Firestore profile already exists.
                const userRef = doc(db, "users", user.uid);
                const userSnapshot = await getDoc(userRef);

                // Create profile only for a new user.
                // Never overwrite an existing customer's role or data.
                if (!userSnapshot.exists()) {
                    await setDoc(userRef, {
                        name: user.displayName || "",
                        email: user.email || "",
                        photoURL: user.photoURL || "",
                        role: "customer",
                        createdAt: serverTimestamp()
                    });
                }

                window.location.href = "index.html";

            } catch (error) {
                console.error("Google Login Error:", error);

                let message = "Google login failed. Please try again.";

                if (error.code === "auth/popup-closed-by-user") {
                    message = "Google sign-in window was closed.";
                } else if (error.code === "auth/popup-blocked") {
                    message = "Your browser blocked the Google sign-in popup.";
                } else if (error.code === "auth/unauthorized-domain") {
                    message = "This website domain is not authorized in Firebase.";
                } else if (error.code === "auth/account-exists-with-different-credential") {
                    message = "An account already exists with this email using another login method.";
                } else if (error.message) {
                    message = error.message;
                }

                alert(message);

            } finally {
                googleButton.disabled = false;
                googleButton.innerHTML = originalHTML;
            }
        });
    }


    let pendingSignup = null;
    let resendTimer = null;

    function setButtonLoading(button, loading, text) {
        if (!button) return;

        if (loading) {
            button.dataset.originalHtml = button.innerHTML;
            button.disabled = true;
            button.innerHTML =
                `<span>${text}</span> <i class="ri-loader-4-line ri-spin"></i>`;
        } else {
            button.disabled = false;
            button.innerHTML = button.dataset.originalHtml || text;
        }
    }

    async function callAuthAPI(endpoint, data) {
        const response = await fetch(`${AUTH_API_URL}${endpoint}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(data)
        });

        const result = await response.json().catch(() => ({}));

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Something went wrong.");
        }

        return result;
    }

    function showSignupFields() {
        signupFields.hidden = false;
        otpSection.hidden = true;
        otpInput.value = "";
    }

    function showOTPSection(email) {
        signupFields.hidden = true;
        otpSection.hidden = false;
        otpEmailText.textContent = email;
        otpInput.focus();
    }

    function startResendCooldown(seconds = 60) {
        clearInterval(resendTimer);

        let remaining = seconds;
        resendButton.disabled = true;

        resendButton.textContent = `Resend code (${remaining}s)`;

        resendTimer = setInterval(() => {
            remaining--;

            if (remaining <= 0) {
                clearInterval(resendTimer);
                resendButton.disabled = false;
                resendButton.textContent = "Resend OTP";
                return;
            }

            resendButton.textContent = `Resend code (${remaining}s)`;
        }, 1000);
    }

    // ================= LOGIN =================

    if (loginForm) {
        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();

            const email = document.getElementById("login-email").value.trim();
            const password = document.getElementById("login-password").value;

            const button = loginForm.querySelector(".auth-submit");

            setButtonLoading(button, true, "Verifying...");

            try {
                await signInWithEmailAndPassword(auth, email, password);
                window.location.href = "index.html";

            } catch (error) {
                console.error("Login error:", error);
                alert("Login Failed: " + error.message);
                setButtonLoading(button, false);
            }
        });
    }

    // ================= SIGNUP: SEND OTP =================

    if (signupForm) {
        signupForm.addEventListener("submit", async (e) => {
            e.preventDefault();

            const name = document.getElementById("signup-name").value.trim();
            const email = document.getElementById("signup-email").value.trim().toLowerCase();
            const password = document.getElementById("signup-password").value;

            const button = signupForm.querySelector(".auth-submit");

            if (!name || !email || password.length < 6) {
                alert("Please enter valid signup details.");
                return;
            }

            pendingSignup = { name, email, password };

            setButtonLoading(button, true, "Sending OTP...");

            try {
                await callAuthAPI("/auth/send-otp", {
                    name,
                    email
                });

                showOTPSection(email);
                startResendCooldown(60);

                alert("Verification code sent to your email.");

            } catch (error) {
                console.error("Send OTP error:", error);
                alert(error.message);
                pendingSignup = null;

            } finally {
                setButtonLoading(button, false);
            }
        });
    }

    // ================= VERIFY OTP + CREATE ACCOUNT =================

    if (otpForm) {
        otpForm.addEventListener("submit", async (e) => {
            e.preventDefault();

            if (!pendingSignup) {
                alert("Signup session expired. Please start again.");
                showSignupFields();
                return;
            }

            const otp = otpInput.value.trim();
            const button = otpForm.querySelector(".auth-submit");

            if (!/^\d{6}$/.test(otp)) {
                alert("Enter the valid 6-digit OTP.");
                return;
            }

            setButtonLoading(button, true, "Verifying OTP...");

            try {
                // Step 1: Verify OTP through Cloudflare Worker.
                await callAuthAPI("/auth/verify-otp", {
                    email: pendingSignup.email,
                    otp
                });

                // Step 2: Create Firebase account after OTP verification.
                const userCredential = await createUserWithEmailAndPassword(
                    auth,
                    pendingSignup.email,
                    pendingSignup.password
                );

                const user = userCredential.user;

                // Step 3: Save customer profile in Firestore.
                await setDoc(doc(db, "users", user.uid), {
                    name: pendingSignup.name,
                    email: pendingSignup.email,
                    role: "customer",
                    createdAt: new Date()
                });

                clearInterval(resendTimer);
                pendingSignup = null;

                alert("Account successfully created! Welcome to Johar Horizons.");
                window.location.href = "index.html";

            } catch (error) {
                console.error("OTP/signup error:", error);

                alert(
                    error.message ||
                    "Verification failed. Please try again."
                );

            } finally {
                setButtonLoading(button, false);
            }
        });
    }

    // ================= RESEND OTP =================

    if (resendButton) {
        resendButton.addEventListener("click", async () => {
            if (!pendingSignup || resendButton.disabled) return;

            resendButton.disabled = true;
            resendButton.textContent = "Sending...";

            try {
                await callAuthAPI("/auth/send-otp", {
                    name: pendingSignup.name,
                    email: pendingSignup.email
                });

                alert("A new verification code has been sent.");
                startResendCooldown(60);

            } catch (error) {
                alert(error.message);
                resendButton.disabled = false;
                resendButton.textContent = "Resend OTP";
            }
        });
    }

    // ================= BACK TO SIGNUP =================

    if (backSignupButton) {
        backSignupButton.addEventListener("click", () => {
            clearInterval(resendTimer);
            pendingSignup = null;
            showSignupFields();
        });
    }

});
