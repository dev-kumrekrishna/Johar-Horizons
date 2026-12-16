import { auth, db, uploadPfp, resolveStorageUrl, addCacheBust } from "./config.js";
import {
    onAuthStateChanged,
    signOut,
    updateProfile,
    sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import {
    doc,
    getDoc,
    setDoc,
    collection,
    getDocs,
    query,
    where,
    deleteDoc
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const ORDER_API_URL = "https://jh-order-api.dev-kumrekrishna.workers.dev";

const FALLBACK_PFP = (email) =>
    `https://ui-avatars.com/api/?name=${encodeURIComponent(email || "Johar User")}&background=08fb8f&color=000`;
const FALLBACK_PRODUCT = "assets/logos/JH-Logo-White.png";
const STORAGE_ADDR_KEY = "jh_saved_addresses";
const STORAGE_CHECKOUT_ADDR_KEY = "jh_selected_checkout_address_id";

const PRESET_LABELS = ["Home", "Business", "Other"];

const CANCEL_PRESET_REASONS = [
    "Ordered by mistake",
    "Changed my mind",
    "Delivery time is too long",
    "Found a better price elsewhere",
    "Need to change delivery address or size",
    "Other"
];

const VIEW_HASH_MAP = {
    "": "overview",
    "#overview": "overview",
    "#edit-profile": "edit-profile",
    "#personal-info": "edit-profile",
    "#my-orders": "my-orders",
    "#my-wishlist": "my-wishlist",
    "#saved-addresses": "saved-addresses",
    "#account-settings": "account-settings"
};

const state = {
    user: null,
    userRef: null,
    profile: {},
    addresses: [],
    orders: [],
    activeOrderId: null,
    selectedLabelType: "Home",
    pendingDeleteId: null,
    pendingCancelOrder: null
};

const productDocCache = new Map();
let allProductsCache = null;

/* =========================================================
   UTILITIES
========================================================= */

function imageUrl(value) {
    return addCacheBust(resolveStorageUrl(value));
}

function esc(value = "") {
    return String(value).replace(/[&<>'"]/g, (c) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;"
    }[c]));
}

function showToast(message, isError = false) {
    const toast = document.getElementById("profileToast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("error", isError);
    toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("show"), 3200);
}

function generateAddressId() {
    if (crypto?.randomUUID) return `addr_${crypto.randomUUID().slice(0, 12)}`;
    return `addr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatAddressOneLine(addr) {
    if (!addr) return "";
    const parts = [
        addr.street,
        addr.locality,
        addr.city,
        addr.state ? `${addr.state}${addr.pincode ? ` - ${addr.pincode}` : ""}` : addr.pincode,
        addr.country
    ].filter((part) => part && String(part).trim());
    return parts.join(", ");
}

function getLabelIconClass(labelType, label = "") {
    const normalized = (labelType || label || "").toLowerCase();
    if (normalized === "home") return "ri-home-4-line";
    if (normalized === "business" || normalized === "work" || normalized === "office") {
        return "ri-building-2-line";
    }
    if (normalized === "other") return "ri-map-pin-line";
    return "ri-price-tag-3-line";
}

function setPfp(url, email) {
    const finalUrl = imageUrl(url) || FALLBACK_PFP(email);
    ["mainProfilePic", "editProfilePic", "desktopPfp", "mobilePfp"].forEach((id) => {
        const img = document.getElementById(id);
        if (!img) return;
        img.src = finalUrl;
        img.onerror = () => {
            img.onerror = null;
            img.src = FALLBACK_PFP(email);
        };
    });
}

function syncDisplayNameUI(name) {
    ["mainProfileName", "desktopUserName", "mobileUserName"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = name;
    });
}

function updateBadgeCount(id, count) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(count);
}

/* =========================================================
   VIEW NAVIGATION (HASH ROUTING)
========================================================= */

function renderViewFromHash() {
    const hash = window.location.hash || "";

    if (hash.startsWith("#order/")) {
        const orderId = decodeURIComponent(hash.slice("#order/".length));
        state.activeOrderId = orderId;
        document.querySelectorAll(".profile-view").forEach((section) => {
            const isMatch = section.id === "view-order-detail";
            section.hidden = !isMatch;
            section.classList.toggle("active", isMatch);
        });
        renderOrderDetailView(orderId);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
    }

    const targetView = VIEW_HASH_MAP[hash] || "overview";
    document.querySelectorAll(".profile-view").forEach((section) => {
        const isMatch = section.id === `view-${targetView}`;
        section.hidden = !isMatch;
        section.classList.toggle("active", isMatch);
    });

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function navigateTo(viewName) {
    const targetHash = viewName === "overview" ? "" : `#${viewName}`;
    if (targetHash === "") {
        history.pushState(null, "", window.location.pathname + window.location.search);
        renderViewFromHash();
    } else if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
    } else {
        renderViewFromHash();
    }
}

/* =========================================================
   ADDRESS NORMALIZATION & PERSISTENCE
========================================================= */

function normalizeAddresses(data, fallbackName = "", fallbackPhone = "") {
    let list = Array.isArray(data.addresses)
        ? data.addresses
              .filter((item) => item && typeof item === "object")
              .map((item) => {
                  const rawLabel = String(item.label || item.labelType || "Home").trim();
                  const labelType = PRESET_LABELS.includes(item.labelType)
                      ? item.labelType
                      : PRESET_LABELS.includes(rawLabel)
                      ? rawLabel
                      : "Custom";
                  return {
                      id: item.id || generateAddressId(),
                      labelType,
                      label: rawLabel || "Home",
                      fullName: String(item.fullName || fallbackName).trim(),
                      phone: String(item.phone || fallbackPhone).trim(),
                      street: String(item.street || "").trim(),
                      locality: String(item.locality || "").trim(),
                      city: String(item.city || "").trim(),
                      state: String(item.state || "").trim(),
                      pincode: String(item.pincode || "").trim(),
                      country: String(item.country || "India").trim(),
                      isDefault: Boolean(item.isDefault),
                      createdAt: item.createdAt || Date.now(),
                      updatedAt: item.updatedAt || Date.now()
                  };
              })
        : [];

    if (list.length === 0 && typeof data.address === "string" && data.address.trim()) {
        list.push({
            id: "addr_legacy_default",
            labelType: "Home",
            label: "Home",
            fullName: fallbackName,
            phone: fallbackPhone,
            street: data.address.trim(),
            locality: "",
            city: "",
            state: "",
            pincode: "",
            country: "India",
            isDefault: true,
            createdAt: Date.now(),
            updatedAt: Date.now()
        });
    }

    if (list.length > 0) {
        const defaultIdx = list.findIndex((a) => a.isDefault);
        const activeIdx = defaultIdx >= 0 ? defaultIdx : 0;
        list = list.map((a, i) => ({ ...a, isDefault: i === activeIdx }));
    }

    return list;
}

function syncAddressesToCache(addresses) {
    try {
        localStorage.setItem(STORAGE_ADDR_KEY, JSON.stringify(addresses));
        const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0] || null;
        const currentSelected = localStorage.getItem(STORAGE_CHECKOUT_ADDR_KEY);
        if (!currentSelected || !addresses.some((a) => a.id === currentSelected)) {
            if (defaultAddr) {
                localStorage.setItem(STORAGE_CHECKOUT_ADDR_KEY, defaultAddr.id);
            } else {
                localStorage.removeItem(STORAGE_CHECKOUT_ADDR_KEY);
            }
        }
    } catch {
        // Ignore private browsing storage errors
    }
}

async function persistAddresses(nextAddresses) {
    if (!state.userRef) return;

    let normalized = [...nextAddresses];
    if (normalized.length > 0 && !normalized.some((a) => a.isDefault)) {
        normalized[0] = { ...normalized[0], isDefault: true };
    }

    const defaultAddr = normalized.find((a) => a.isDefault) || normalized[0] || null;
    const legacyAddressString = defaultAddr ? formatAddressOneLine(defaultAddr) : "";

    await setDoc(
        state.userRef,
        {
            addresses: normalized,
            defaultAddressId: defaultAddr ? defaultAddr.id : null,
            address: legacyAddressString
        },
        { merge: true }
    );

    state.addresses = normalized;
    state.profile.addresses = normalized;
    state.profile.address = legacyAddressString;
    syncAddressesToCache(normalized);
    renderSavedAddresses();
}

/* =========================================================
   SAVED ADDRESSES UI & MODAL CONTROLLER
========================================================= */

function renderSavedAddresses() {
    const container = document.getElementById("savedAddressesContainer");
    updateBadgeCount("addressesCountBadge", state.addresses.length);
    if (!container) return;

    if (state.addresses.length === 0) {
        container.innerHTML = `
            <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
                <i class="ri-map-pin-add-line empty-icon"></i>
                <h3>No saved addresses yet</h3>
                <p>Add your home, business, hostel, or any custom delivery address for faster checkout.</p>
                <button type="button" class="btn btn-primary mt-12" id="emptyAddAddressBtn">
                    <i class="ri-add-line"></i> Add New Address
                </button>
            </div>
        `;
        document.getElementById("emptyAddAddressBtn")?.addEventListener("click", () => openAddressModal());
        return;
    }

    const sorted = [...state.addresses].sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    container.innerHTML = sorted
        .map((addr) => {
            const iconClass = getLabelIconClass(addr.labelType, addr.label);
            const line1 = [addr.street, addr.locality].filter(Boolean).join(", ");
            const cityState = [addr.city, addr.state].filter(Boolean).join(", ");
            const line2 = [cityState, addr.pincode].filter(Boolean).join(" - ");
            const line3 = addr.country || "";

            return `
                <article class="address-card glass-panel ${addr.isDefault ? "is-default" : ""}" data-address-id="${esc(addr.id)}">
                    <div class="address-card-header">
                        <div class="address-label-group">
                            <span class="address-label-badge">
                                <i class="${iconClass}"></i>
                                ${esc(addr.label)}
                            </span>
                            ${addr.isDefault ? `<span class="default-pill">Default</span>` : ""}
                        </div>
                    </div>

                    ${addr.fullName ? `<p class="address-recipient">${esc(addr.fullName)}</p>` : ""}

                    <p class="address-lines">
                        ${line1 ? `${esc(line1)}<br>` : ""}
                        ${line2 ? `${esc(line2)}<br>` : ""}
                        ${line3 ? `${esc(line3)}` : ""}
                    </p>

                    ${
                        addr.phone
                            ? `<div class="address-phone"><i class="ri-phone-line"></i> ${esc(addr.phone)}</div>`
                            : ""
                    }

                    <div class="address-actions">
                        <button type="button" class="addr-action-btn" data-action="edit" data-id="${esc(addr.id)}">
                            <i class="ri-edit-line"></i> Edit
                        </button>
                        <button type="button" class="addr-action-btn delete-btn" data-action="delete" data-id="${esc(addr.id)}">
                            <i class="ri-delete-bin-line"></i> Delete
                        </button>
                        ${
                            !addr.isDefault
                                ? `<button type="button" class="addr-action-btn default-btn" data-action="default" data-id="${esc(addr.id)}">
                                       <i class="ri-check-double-line"></i> Set as Default
                                   </button>`
                                : ""
                        }
                    </div>
                </article>
            `;
        })
        .join("");
}

function setSelectedLabelType(labelType, customValue = "") {
    state.selectedLabelType = labelType;
    const chips = document.querySelectorAll("#addressLabelChips .label-chip");
    chips.forEach((chip) => {
        chip.classList.toggle("active", chip.dataset.labelType === labelType);
    });

    const customGroup = document.getElementById("customLabelGroup");
    const customInput = document.getElementById("addrCustomLabel");
    const isCustom = labelType === "Custom";

    if (customGroup) customGroup.hidden = !isCustom;
    if (customInput) {
        customInput.required = isCustom;
        if (isCustom) {
            customInput.value = customValue || customInput.value;
            setTimeout(() => customInput.focus(), 40);
        } else {
            customInput.value = "";
        }
    }
}

function openAddressModal(existingAddress = null) {
    const modal = document.getElementById("addressModal");
    const title = document.getElementById("addressModalTitle");
    const form = document.getElementById("addressForm");
    if (!modal || !form) return;

    form.reset();

    if (existingAddress) {
        if (title) title.textContent = "Edit Address";
        document.getElementById("addrId").value = existingAddress.id;
        document.getElementById("addrFullName").value = existingAddress.fullName || "";
        document.getElementById("addrPhone").value = existingAddress.phone || "";
        document.getElementById("addrStreet").value = existingAddress.street || "";
        document.getElementById("addrLocality").value = existingAddress.locality || "";
        document.getElementById("addrCity").value = existingAddress.city || "";
        document.getElementById("addrState").value = existingAddress.state || "";
        document.getElementById("addrPincode").value = existingAddress.pincode || "";
        document.getElementById("addrCountry").value = existingAddress.country || "India";
        document.getElementById("addrIsDefault").checked = Boolean(existingAddress.isDefault);

        const isPreset = PRESET_LABELS.includes(existingAddress.labelType);
        setSelectedLabelType(
            isPreset ? existingAddress.labelType : "Custom",
            isPreset ? "" : existingAddress.label
        );
    } else {
        if (title) title.textContent = "Add New Address";
        document.getElementById("addrId").value = "";
        document.getElementById("addrFullName").value = state.profile.name || "";
        document.getElementById("addrPhone").value = state.profile.phone || "";
        document.getElementById("addrCountry").value = "India";
        document.getElementById("addrIsDefault").checked = state.addresses.length === 0;
        setSelectedLabelType("Home");
    }

    modal.hidden = false;
    document.body.style.overflow = "hidden";
}

function closeAddressModal() {
    const modal = document.getElementById("addressModal");
    if (modal) modal.hidden = true;
    document.body.style.overflow = "";
}

function openDeleteModal(addressId) {
    const addr = state.addresses.find((a) => a.id === addressId);
    if (!addr) return;
    state.pendingDeleteId = addressId;

    const text = document.getElementById("deleteConfirmText");
    if (text) {
        text.textContent = `Remove "${addr.label}" (${addr.street || "Saved Address"}) from your saved addresses?`;
    }

    const modal = document.getElementById("deleteConfirmModal");
    if (modal) modal.hidden = false;
    document.body.style.overflow = "hidden";
}

function closeDeleteModal() {
    state.pendingDeleteId = null;
    const modal = document.getElementById("deleteConfirmModal");
    if (modal) modal.hidden = true;
    document.body.style.overflow = "";
}

/* =========================================================
   CUSTOM CANCEL ORDER POPUP MODAL
========================================================= */

function ensureCancelModalInjected() {
    if (document.getElementById("jhCancelOrderModal")) return;

    const style = document.createElement("style");
    style.id = "jhCancelOrderModalStyles";
    style.textContent = `
        .jh-cancel-backdrop {
            position: fixed;
            inset: 0;
            z-index: 9999;
            background: rgba(5, 9, 8, 0.78);
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px;
        }
        .jh-cancel-backdrop[hidden] {
            display: none !important;
        }
        .jh-cancel-dialog {
            width: 100%;
            max-width: 460px;
            background: #101715;
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 18px;
            padding: 22px;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
            color: #f3f7f5;
            animation: jhCancelPopIn 0.18s ease-out;
        }
        @keyframes jhCancelPopIn {
            from { opacity: 0; transform: translateY(10px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .jh-cancel-head {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 10px;
        }
        .jh-cancel-title-wrap {
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .jh-cancel-icon {
            width: 38px;
            height: 38px;
            border-radius: 10px;
            background: rgba(255, 92, 92, 0.14);
            border: 1px solid rgba(255, 92, 92, 0.35);
            color: #ff6b6b;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 19px;
            flex-shrink: 0;
        }
        .jh-cancel-title {
            margin: 0;
            font-size: 17px;
            font-weight: 700;
            color: #ffffff;
        }
        .jh-cancel-sub {
            margin: 2px 0 0;
            font-size: 12.5px;
            color: #9fb0aa;
        }
        .jh-cancel-close {
            background: rgba(255, 255, 255, 0.06);
            border: 1px solid rgba(255, 255, 255, 0.1);
            color: #cbd5d1;
            width: 32px;
            height: 32px;
            border-radius: 8px;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 18px;
        }
        .jh-cancel-close:hover {
            background: rgba(255, 255, 255, 0.12);
            color: #fff;
        }
        .jh-cancel-refund-note {
            margin: 10px 0 14px;
            padding: 10px 12px;
            border-radius: 10px;
            background: rgba(8, 251, 143, 0.08);
            border: 1px solid rgba(8, 251, 143, 0.25);
            color: #9ff7ce;
            font-size: 12.5px;
            line-height: 1.45;
        }
        .jh-cancel-reasons {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin: 14px 0;
        }
        .jh-cancel-option {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 11px 13px;
            border-radius: 11px;
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.09);
            cursor: pointer;
            transition: all 0.15s ease;
            font-size: 13.5px;
            color: #e4ece9;
        }
        .jh-cancel-option:hover {
            background: rgba(255, 255, 255, 0.06);
            border-color: rgba(255, 255, 255, 0.2);
        }
        .jh-cancel-option.is-selected {
            background: rgba(8, 251, 143, 0.08);
            border-color: #08fb8f;
            color: #ffffff;
        }
        .jh-cancel-option input[type="radio"] {
            accent-color: #08fb8f;
            width: 16px;
            height: 16px;
            margin: 0;
            cursor: pointer;
        }
        .jh-cancel-other-wrap {
            margin-top: 4px;
            margin-bottom: 14px;
        }
        .jh-cancel-other-input {
            width: 100%;
            box-sizing: border-box;
            background: #0a0f0e;
            border: 1px solid rgba(255, 255, 255, 0.16);
            border-radius: 10px;
            padding: 11px 12px;
            color: #ffffff;
            font-size: 13.5px;
            font-family: inherit;
            resize: vertical;
            min-height: 76px;
            outline: none;
        }
        .jh-cancel-other-input:focus {
            border-color: #08fb8f;
            box-shadow: 0 0 0 3px rgba(8, 251, 143, 0.14);
        }
        .jh-cancel-other-input::placeholder {
            color: #6d7f79;
        }
        .jh-cancel-actions {
            display: flex;
            gap: 10px;
            justify-content: flex-end;
            margin-top: 16px;
        }
        .jh-btn-keep {
            padding: 10px 16px;
            border-radius: 10px;
            background: rgba(255, 255, 255, 0.06);
            border: 1px solid rgba(255, 255, 255, 0.14);
            color: #e4ece9;
            font-size: 13.5px;
            font-weight: 600;
            cursor: pointer;
        }
        .jh-btn-keep:hover {
            background: rgba(255, 255, 255, 0.12);
        }
        .jh-btn-confirm-cancel {
            padding: 10px 18px;
            border-radius: 10px;
            background: #ff4d4f;
            border: 1px solid #ff6b6b;
            color: #ffffff;
            font-size: 13.5px;
            font-weight: 700;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }
        .jh-btn-confirm-cancel:hover:not(:disabled) {
            background: #ff3336;
        }
        .jh-btn-confirm-cancel:disabled {
            opacity: 0.6;
            cursor: not-allowed;
        }
    `;
    document.head.appendChild(style);

    const modal = document.createElement("div");
    modal.id = "jhCancelOrderModal";
    modal.className = "jh-cancel-backdrop";
    modal.hidden = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "jhCancelModalHeading");

    modal.innerHTML = `
        <div class="jh-cancel-dialog">
            <div class="jh-cancel-head">
                <div class="jh-cancel-title-wrap">
                    <span class="jh-cancel-icon"><i class="ri-error-warning-line"></i></span>
                    <div>
                        <h3 class="jh-cancel-title" id="jhCancelModalHeading">Cancel Order</h3>
                        <p class="jh-cancel-sub" id="jhCancelModalOrderRef">Select a reason for cancellation</p>
                    </div>
                </div>
                <button type="button" class="jh-cancel-close" id="jhCancelCloseBtn" aria-label="Close">
                    <i class="ri-close-line"></i>
                </button>
            </div>

            <div class="jh-cancel-refund-note" id="jhCancelRefundNote" hidden>
                <i class="ri-refund-2-line"></i> This is a prepaid UPI order. Once cancelled, your refund will be marked for processing automatically.
            </div>

            <form id="jhCancelOrderForm">
                <div class="jh-cancel-reasons" id="jhCancelReasonList">
                    ${CANCEL_PRESET_REASONS.map((reason, idx) => `
                        <label class="jh-cancel-option ${idx === 0 ? "is-selected" : ""}">
                            <input
                                type="radio"
                                name="jhCancelReason"
                                value="${esc(reason)}"
                                ${idx === 0 ? "checked" : ""}
                            >
                            <span>${esc(reason)}</span>
                        </label>
                    `).join("")}
                </div>

                <div class="jh-cancel-other-wrap" id="jhCancelOtherWrap" hidden>
                    <textarea
                        id="jhCancelOtherInput"
                        class="jh-cancel-other-input"
                        maxlength="280"
                        placeholder="Please type your reason for cancelling this order..."
                    ></textarea>
                </div>

                <div class="jh-cancel-actions">
                    <button type="button" class="jh-btn-keep" id="jhCancelKeepBtn">Keep Order</button>
                    <button type="submit" class="jh-btn-confirm-cancel" id="jhConfirmCancelBtn">
                        <i class="ri-close-circle-line"></i> Confirm Cancellation
                    </button>
                </div>
            </form>
        </div>
    `;

    document.body.appendChild(modal);

    const reasonList = document.getElementById("jhCancelReasonList");
    const otherWrap = document.getElementById("jhCancelOtherWrap");
    const otherInput = document.getElementById("jhCancelOtherInput");

    reasonList?.addEventListener("change", () => {
        const checked = reasonList.querySelector('input[name="jhCancelReason"]:checked');
        reasonList.querySelectorAll(".jh-cancel-option").forEach((lbl) => {
            lbl.classList.toggle("is-selected", lbl.contains(checked));
        });

        const isOther = checked?.value === "Other";
        if (otherWrap) otherWrap.hidden = !isOther;
        if (otherInput) {
            otherInput.required = isOther;
            if (isOther) {
                setTimeout(() => otherInput.focus(), 30);
            } else {
                otherInput.value = "";
            }
        }
    });

    document.getElementById("jhCancelCloseBtn")?.addEventListener("click", closeCancelOrderModal);
    document.getElementById("jhCancelKeepBtn")?.addEventListener("click", closeCancelOrderModal);
    modal.addEventListener("click", (e) => {
        if (e.target === modal) closeCancelOrderModal();
    });

    document.getElementById("jhCancelOrderForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const targetOrder = state.pendingCancelOrder;
        if (!targetOrder) return;

        const checked = reasonList?.querySelector('input[name="jhCancelReason"]:checked');
        const selectedVal = checked?.value || "Changed my mind";
        let finalReason = selectedVal;

        if (selectedVal === "Other") {
            const customText = otherInput?.value.trim() || "";
            if (!customText) {
                showToast("Please enter your cancellation reason.", true);
                otherInput?.focus();
                return;
            }
            finalReason = customText;
        }

        await executeCustomerCancelOrder(targetOrder.id, finalReason);
    });
}

function openCancelOrderModal(order) {
    ensureCancelModalInjected();
    state.pendingCancelOrder = order;

    const modal = document.getElementById("jhCancelOrderModal");
    const refEl = document.getElementById("jhCancelModalOrderRef");
    const refundNote = document.getElementById("jhCancelRefundNote");
    const form = document.getElementById("jhCancelOrderForm");
    const otherWrap = document.getElementById("jhCancelOtherWrap");
    const otherInput = document.getElementById("jhCancelOtherInput");
    const confirmBtn = document.getElementById("jhConfirmCancelBtn");

    form?.reset();
    if (otherWrap) otherWrap.hidden = true;
    if (otherInput) {
        otherInput.required = false;
        otherInput.value = "";
    }

    const reasonList = document.getElementById("jhCancelReasonList");
    reasonList?.querySelectorAll(".jh-cancel-option").forEach((lbl, idx) => {
        const radio = lbl.querySelector('input[type="radio"]');
        if (radio) radio.checked = idx === 0;
        lbl.classList.toggle("is-selected", idx === 0);
    });

    if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<i class="ri-close-circle-line"></i> Confirm Cancellation';
    }

    const displayId = order.orderNumber || order.id.slice(0, 8).toUpperCase();
    if (refEl) {
        refEl.textContent = `Order #${displayId} — Tell us why you want to cancel`;
    }

    if (refundNote) {
        refundNote.hidden = order.payment_status !== "paid";
    }

    if (modal) {
        modal.hidden = false;
        document.body.style.overflow = "hidden";
    }
}

function closeCancelOrderModal() {
    state.pendingCancelOrder = null;
    const modal = document.getElementById("jhCancelOrderModal");
    if (modal) modal.hidden = true;
    document.body.style.overflow = "";
}

async function executeCustomerCancelOrder(orderId, reason) {
    if (!state.user) return;

    const confirmBtn = document.getElementById("jhConfirmCancelBtn");
    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> Cancelling...';
    }

    try {
        const token = await state.user.getIdToken();
        const res = await fetch(
            `${ORDER_API_URL}/api/orders/${encodeURIComponent(orderId)}/cancel`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ reason })
            }
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            throw new Error(data.message || "Could not cancel order.");
        }

        closeCancelOrderModal();
        showToast("Order cancelled successfully!");
        await renderUserOrders(state.user.uid);
        await renderOrderDetailView(orderId);
    } catch (error) {
        console.error("Order cancel error:", error);
        showToast(error.message || "Could not cancel order.", true);
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = '<i class="ri-close-circle-line"></i> Confirm Cancellation';
        }
    }
}

/* =========================================================
   PROFILE PHOTO UPLOAD (REUSES EXISTING R2 WORKER FLOW)
========================================================= */

async function handlePfpUpload(event) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file || !state.user || !state.userRef) return;

    const mainLabel = document.getElementById("uploadLabel");
    const editLabel = document.getElementById("editUploadLabel");
    const editBtnText = document.getElementById("editUploadBtnText");

    if (mainLabel) mainLabel.innerHTML = '<i class="ri-loader-4-line ri-spin"></i>';
    if (editLabel) editLabel.innerHTML = '<i class="ri-loader-4-line ri-spin"></i>';
    if (editBtnText) editBtnText.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> Uploading...';

    try {
        const r2Url = await uploadPfp(state.user.uid, file);
        if (!r2Url) throw new Error("R2 upload failed");
        await setDoc(state.userRef, { pfp: r2Url }, { merge: true });
        state.profile.pfp = r2Url;
        setPfp(r2Url, state.user.email);
        showToast("Profile photo updated!");
    } catch (error) {
        console.error("PFP upload error:", error);
        showToast("Photo upload failed. Please try again.", true);
    } finally {
        if (mainLabel) mainLabel.innerHTML = '<i class="ri-camera-line"></i>';
        if (editLabel) editLabel.innerHTML = '<i class="ri-camera-line"></i>';
        if (editBtnText) editBtnText.innerHTML = '<i class="ri-upload-2-line"></i> Change Photo';
        input.value = "";
    }
}

/* =========================================================
   D1 ORDER NORMALIZATION & FIRESTORE PRODUCT HYDRATION
========================================================= */

function parseDateSafe(value) {
    if (!value) return null;
    if (typeof value?.toDate === "function") return value.toDate();
    if (typeof value?.seconds === "number") return new Date(value.seconds * 1000);
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateTime(dateObj) {
    if (!dateObj) return "";
    return dateObj.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

function deriveD1DisplayStatus(raw) {
    const orderStatus = String(raw.order_status || "placed").toLowerCase();
    const shippingStatus = String(raw.shipping_status || "not_created").toLowerCase();
    const refundStatus = String(raw.refund_status || "not_applicable").toLowerCase();

    if (refundStatus === "completed" || refundStatus === "processed") return "REFUND COMPLETED";
    if (refundStatus === "initiated" || refundStatus === "processing") return "REFUND INITIATED";
    if (refundStatus === "failed") return "REFUND FAILED";

    if (orderStatus === "cancelled" || orderStatus === "canceled") return "CANCELLED";
    if (shippingStatus === "returned" || orderStatus === "returned") return "RETURNED";
    if (shippingStatus === "delivery_failed" || shippingStatus === "failed") return "DELIVERY FAILED";
    if (shippingStatus === "delayed") return "DELAYED";
    if (shippingStatus === "delivered" || orderStatus === "delivered") return "DELIVERED";
    if (shippingStatus === "out_for_delivery") return "OUT FOR DELIVERY";
    if (shippingStatus === "in_transit") return "IN TRANSIT";
    if (shippingStatus === "shipped" || orderStatus === "shipped") return "SHIPPED";
    if (orderStatus === "packed") return "PACKED";
    if (orderStatus === "confirmed") return "CONFIRMED";

    return "PLACED";
}

function parseVariantString(variantStr) {
    if (!variantStr) return { color: "", size: "" };
    let color = "";
    let size = "";
    String(variantStr)
        .split("/")
        .map((part) => part.trim())
        .forEach((part) => {
            if (/^colou?r:/i.test(part)) {
                color = part.replace(/^colou?r:\s*/i, "").trim();
            } else if (/^size:/i.test(part)) {
                size = part.replace(/^size:\s*/i, "").trim();
            } else if (!color) {
                color = part;
            }
        });
    return { color, size };
}

function normalizeD1Order(raw, detailPayload = null) {
    const created = parseDateSafe(raw.created_at) || new Date();
    const rawItems = Array.isArray(detailPayload?.items)
        ? detailPayload.items
        : Array.isArray(raw.items)
        ? raw.items
        : [];

    const normalizedItems = rawItems.map((it) => {
        const parsedVar = parseVariantString(it.selected_variant || it.selectedVariant);
        return {
            productId: it.product_id || it.productId || "",
            name: it.product_name || it.name || "Johar Horizons Item",
            price: Number(it.unit_price ?? it.price ?? 0),
            qty: Number(it.quantity ?? it.qty ?? 1),
            size: it.size || parsedVar.size || "",
            color: it.color || parsedVar.color || ""
        };
    });

    const totalCount = normalizedItems.reduce((sum, it) => sum + (it.qty || 1), 0) || 1;
    const payMethodRaw = String(raw.payment_method || "").toLowerCase();
    const payStatusRaw = String(raw.payment_status || "").toLowerCase();

    const paymentLabel =
        payMethodRaw === "razorpay"
            ? payStatusRaw === "paid"
                ? "UPI / Online (Paid)"
                : payStatusRaw === "refunded"
                ? "UPI / Online (Refunded)"
                : payStatusRaw === "failed"
                ? "UPI / Online (Failed)"
                : "UPI / Online (Pending)"
            : payStatusRaw === "paid"
            ? "Cash on Delivery (Paid)"
            : "Cash on Delivery";

    const addrObj = detailPayload?.address || raw.address || null;
    const formattedAddress = addrObj
        ? {
              fullName: addrObj.recipient_name || raw.customer_name || "",
              phone: addrObj.phone || "",
              street: addrObj.address_line1 || "",
              locality: addrObj.address_line2 || "",
              city: addrObj.city || "",
              state: addrObj.state || "",
              pincode: addrObj.postal_code || "",
              country: addrObj.country || "India"
          }
        : null;

    const eventsList = Array.isArray(detailPayload?.events)
        ? detailPayload.events
              .filter(
                  (ev) =>
                      !String(ev.event_type || "").startsWith("email_") &&
                      !String(ev.event_type || "").startsWith("admin_email_")
              )
              .map((ev) => ({
                  status: ev.new_status || ev.event_type || "",
                  title: ev.new_status || "",
                  description: ev.description || "",
                  timestamp: ev.created_at
              }))
        : [];

    const orderStatus = String(raw.order_status || "placed").toLowerCase();
    const shippingStatus = String(raw.shipping_status || "not_created").toLowerCase();
    const canCancel =
        ["placed", "confirmed", "packed"].includes(orderStatus) &&
        ["not_created", "ready_to_ship"].includes(shippingStatus);

    return {
        id: raw.id,
        orderNumber: raw.order_number || raw.id.slice(0, 8).toUpperCase(),
        _source: "d1",
        _raw: raw,
        _detailLoaded: Boolean(detailPayload),
        canCancel,
        created,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
        status: deriveD1DisplayStatus(raw),
        order_status: orderStatus,
        shipping_status: shippingStatus,
        refund_status: String(raw.refund_status || "not_applicable").toLowerCase(),
        payment_status: payStatusRaw,
        customerName: raw.customer_name || "",
        customerEmail: raw.customer_email || "",
        items: normalizedItems,
        itemsCount: totalCount,
        subtotal: Number(raw.subtotal ?? raw.total_amount ?? 0),
        shippingFee: Number(raw.shipping_charge ?? 0),
        discount: Number(raw.discount ?? 0),
        totalPrice: Number(raw.total_amount ?? 0),
        paymentMethod: paymentLabel,
        shippingAddress: formattedAddress,
        trackingHistory: eventsList
    };
}

function getStatusMeta(rawStatus = "PLACED") {
    const s = String(rawStatus || "PLACED").trim().toUpperCase().replace(/_/g, " ");

    if (s.includes("CANCEL")) {
        return { label: "CANCELLED", pillClass: "status-cancelled", stepIndex: -1, special: "cancelled", warning: false };
    }

    if (s.includes("REFUND COMPLETED")) {
        return { label: "REFUND COMPLETED", pillClass: "status-delivered", stepIndex: -1, special: "refund_completed", warning: true };
    }

    if (s.includes("REFUND")) {
        return { label: s, pillClass: "status-processing", stepIndex: -1, special: "refund", warning: true };
    }

    if (s.includes("RETURN")) {
        return { label: "RETURNED", pillClass: "status-cancelled", stepIndex: 6, special: "returned", warning: true };
    }

    if (s.includes("DELIVERY FAILED") || s.includes("FAILED")) {
        return { label: "DELIVERY FAILED", pillClass: "status-cancelled", stepIndex: 5, special: "delivery_failed", warning: true };
    }

    if (s.includes("DELAY")) {
        return { label: "DELIVERY DELAYED", pillClass: "status-processing", stepIndex: 4, special: "delayed", warning: true };
    }

    if (s.includes("DELIVERED")) {
        return { label: "DELIVERED", pillClass: "status-delivered", stepIndex: 6, special: "", warning: false };
    }

    if (s.includes("OUT FOR DELIVERY")) {
        return { label: "OUT FOR DELIVERY", pillClass: "status-shipped", stepIndex: 5, special: "", warning: false };
    }

    if (s.includes("IN TRANSIT")) {
        return { label: "IN TRANSIT", pillClass: "status-shipped", stepIndex: 4, special: "", warning: false };
    }

    if (s.includes("SHIP") || s.includes("DISPATCH")) {
        return { label: "SHIPPED", pillClass: "status-shipped", stepIndex: 3, special: "", warning: false };
    }

    if (s.includes("PACK")) {
        return { label: "PACKED", pillClass: "status-processing", stepIndex: 2, special: "", warning: false };
    }

    if (s.includes("CONFIRM")) {
        return { label: "CONFIRMED", pillClass: "status-processing", stepIndex: 1, special: "", warning: false };
    }

    return { label: "PLACED", pillClass: "status-processing", stepIndex: 0, special: "", warning: false };
}

function extractImageField(obj) {
    if (!obj || typeof obj !== "object") return "";

    const directCandidates = [
        obj.image,
        obj.img,
        obj.productImage,
        obj.thumbnail,
        obj.photo,
        obj.imageUrl,
        obj.pic,
        obj.cover
    ];

    for (const candidate of directCandidates) {
        if (typeof candidate === "string" && candidate.trim()) {
            return candidate.trim();
        }
        if (candidate && typeof candidate === "object") {
            const nested = candidate.url || candidate.src || candidate.path || "";
            if (nested) return String(nested).trim();
        }
    }

    const arrayCandidates = [obj.images, obj.gallery, obj.photos, obj.media];
    for (const arr of arrayCandidates) {
        if (Array.isArray(arr) && arr.length > 0) {
            const first = arr[0];
            if (typeof first === "string" && first.trim()) return first.trim();
            if (first && typeof first === "object") {
                const nested = first.url || first.src || first.image || "";
                if (nested) return String(nested).trim();
            }
        }
    }

    return "";
}

function resolveProductImage(rawValue) {
    const val = typeof rawValue === "string" ? rawValue.trim() : extractImageField(rawValue);
    if (!val) return "";
    if (/^data:image\//i.test(val)) return val;
    if (val.startsWith("assets/") || val.startsWith("./assets/") || val.startsWith("/assets/")) {
        return val;
    }
    const resolved = resolveStorageUrl ? resolveStorageUrl(val) : val;
    const finalSrc = resolved || val;
    return addCacheBust ? addCacheBust(finalSrc) : finalSrc;
}

async function fetchProductById(productId) {
    if (!productId) return null;
    const key = String(productId).trim();
    if (productDocCache.has(key)) return productDocCache.get(key);

    try {
        const snap = await getDoc(doc(db, "products", key));
        const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        productDocCache.set(key, data);
        return data;
    } catch (err) {
        console.warn("Product fetch by ID skipped:", key, err);
        return null;
    }
}

async function fetchProductByName(name) {
    const target = String(name || "").trim().toLowerCase();
    if (!target || target.startsWith("total items:") || target.startsWith("johar horizons order")) {
        return null;
    }

    try {
        if (!allProductsCache) {
            const snap = await getDocs(collection(db, "products"));
            allProductsCache = [];
            snap.forEach((d) => allProductsCache.push({ id: d.id, ...d.data() }));
        }

        return (
            allProductsCache.find((p) => {
                const pName = String(p.name || p.title || "").trim().toLowerCase();
                return pName && pName === target;
            }) || null
        );
    } catch (err) {
        console.warn("Product fetch by name skipped:", err);
        return null;
    }
}

function extractOrderItems(order) {
    const rawList = Array.isArray(order.items)
        ? order.items
        : Array.isArray(order.cartItems)
        ? order.cartItems
        : Array.isArray(order.products)
        ? order.products
        : [];

    if (rawList.length > 0) {
        return rawList.map((item) => ({
            productId: item.productId || item.id || item.pid || "",
            name: item.name || item.title || item.productName || "Johar Horizons Item",
            image: extractImageField(item) || extractImageField(order),
            price: Number(item.price ?? item.unitPrice ?? 0),
            qty: Number(item.qty ?? item.quantity ?? 1),
            size: item.size || "",
            color: item.color || item.variant || ""
        }));
    }

    const count = Number(order.itemsCount || 1);
    return [
        {
            productId: order.productId || order.pid || "",
            name:
                order.productName ||
                order.itemName ||
                order.title ||
                `Total Items: ${count}`,
            image: extractImageField(order),
            price: Number(order.totalPrice || order.total || 0),
            qty: count,
            size: order.size || "",
            color: order.color || ""
        }
    ];
}

async function hydrateOrderItems(order) {
    if (Array.isArray(order._hydratedItems)) return order._hydratedItems;

    const baseItems = extractOrderItems(order);
    const hydrated = await Promise.all(
        baseItems.map(async (item) => {
            let img = item.image;
            let name = item.name;
            let productId = item.productId;

            if (!img && productId) {
                const prod = await fetchProductById(productId);
                if (prod) {
                    img = extractImageField(prod);
                    if (!name || name.startsWith("Total Items:")) {
                        name = prod.name || prod.title || name;
                    }
                }
            }

            if (!img && name) {
                const prod = await fetchProductByName(name);
                if (prod) {
                    img = extractImageField(prod);
                    productId = productId || prod.id;
                }
            }

            return {
                ...item,
                productId,
                name,
                image: img,
                resolvedImage: resolveProductImage(img) || FALLBACK_PRODUCT
            };
        })
    );

    order._hydratedItems = hydrated;
    return hydrated;
}

function buildTrackingSteps(order, statusMeta) {
    const createdDate = parseDateSafe(order.createdAt) || new Date();
    const updatedDate = parseDateSafe(order.updatedAt);

    const customEvents = Array.isArray(order.trackingHistory || order.timeline)
        ? (order.trackingHistory || order.timeline)
        : [];

    const findEvent = (keywords) =>
        customEvents.find((ev) => {
            const value = `${ev.status || ""} ${ev.title || ""} ${ev.description || ""} ${ev.event_type || ""}`.toLowerCase();
            return keywords.some((kw) => value.includes(kw));
        });

    const standardSteps = [
        {
            title: "Order Placed",
            desc: "Your order has been received by Johar Horizons.",
            keywords: ["placed", "pending", "processing", "order_created"],
            date: formatDateTime(createdDate)
        },
        {
            title: "Order Confirmed",
            desc: "Your order has been confirmed.",
            keywords: ["confirm"],
            date: statusMeta.stepIndex >= 1
                ? formatDateTime(parseDateSafe(order.confirmedAt || updatedDate))
                : ""
        },
        {
            title: "Packed",
            desc: "Your item(s) have been packed and are ready for dispatch.",
            keywords: ["pack", "ready_to_ship"],
            date: statusMeta.stepIndex >= 2
                ? formatDateTime(parseDateSafe(order.packedAt || updatedDate))
                : ""
        },
        {
            title: "Shipped",
            desc: order.courier
                ? `Handed over to ${order.courier}.`
                : "Your package has left our fulfillment hub.",
            keywords: ["ship", "dispatch"],
            date: statusMeta.stepIndex >= 3
                ? formatDateTime(parseDateSafe(order.shippedAt || updatedDate))
                : ""
        },
        {
            title: "In Transit",
            desc: "Your package is moving through the delivery network.",
            keywords: ["in_transit", "in transit"],
            date: statusMeta.stepIndex >= 4
                ? formatDateTime(parseDateSafe(order.inTransitAt || updatedDate))
                : ""
        },
        {
            title: "Out for Delivery",
            desc: "Your delivery partner is on the way to your address.",
            keywords: ["out_for_delivery", "out for delivery"],
            date: statusMeta.stepIndex >= 5
                ? formatDateTime(parseDateSafe(order.outForDeliveryAt || updatedDate))
                : ""
        },
        {
            title: "Delivered",
            desc: "Your package was successfully delivered.",
            keywords: ["deliver"],
            date: statusMeta.stepIndex === 6
                ? formatDateTime(parseDateSafe(order.deliveredAt || updatedDate))
                : ""
        }
    ];

    const steps = standardSteps.map((step, index) => {
        const matched = findEvent(step.keywords);

        const isDone =
            statusMeta.stepIndex >= 0 &&
            index < statusMeta.stepIndex;

        const isCurrent =
            statusMeta.stepIndex === index &&
            !statusMeta.special;

        const stateClass = isDone
            ? "is-completed"
            : isCurrent
            ? "is-active"
            : "is-pending";

        const eventDate = matched?.timestamp
            ? formatDateTime(parseDateSafe(matched.timestamp))
            : step.date;

        return {
            title: step.title,
            desc: matched?.description ||
                matched?.message ||
                (isDone || isCurrent ? step.desc : "Pending update"),
            date: eventDate,
            state: stateClass,
            icon: isDone
                ? "ri-check-line"
                : isCurrent
                ? "ri-truck-line"
                : "ri-time-line"
        };
    });

    // Cancellation: separate red point, normal delivery timeline remains unchanged.
    if (statusMeta.special === "cancelled") {
        const event = findEvent(["cancel"]);

        steps.push({
            title: "Order Cancelled",
            desc: event?.description ||
                event?.message ||
                order.cancelReason ||
                "This order was cancelled.",
            date: formatDateTime(
                parseDateSafe(event?.timestamp || order.cancelledAt || updatedDate)
            ),
            state: "is-cancelled",
            icon: "ri-close-line"
        });

        return steps;
    }

    // Exceptional statuses appear only when they occur.
    const specialConfig = {
        delayed: {
            title: "Delivery Delayed",
            desc: "Your delivery is taking longer than expected.",
            keywords: ["delay", "delayed"],
            insertAfter: 5
        },
        delivery_failed: {
            title: "Delivery Attempt Failed",
            desc: "The delivery partner could not complete the delivery attempt.",
            keywords: ["delivery_failed", "delivery failed", "attempt failed"],
            insertAfter: 6
        },
        returned: {
            title: "Returned to Seller",
            desc: "The parcel is being returned to Johar Horizons.",
            keywords: ["return", "rto"],
            insertAfter: 7
        },
        refund: {
            title: "Refund Initiated",
            desc: "Your refund request is being processed.",
            keywords: ["refund", "initiated"],
            insertAfter: 0
        },
        refund_completed: {
            title: "Refund Completed",
            desc: "Your refund has been completed.",
            keywords: ["refund", "completed", "processed"],
            insertAfter: 0
        }
    };

    if (statusMeta.special && specialConfig[statusMeta.special]) {
        const config = specialConfig[statusMeta.special];
        const event = findEvent(config.keywords);

        steps.splice(config.insertAfter, 0, {
            title: event?.new_status || event?.title || config.title,
            desc: event?.description || event?.message || config.desc,
            date: formatDateTime(parseDateSafe(event?.timestamp || updatedDate)),
            state: "is-warning",
            icon: statusMeta.special === "refund_completed"
                ? "ri-check-double-line"
                : "ri-alert-line"
        });
    }

    return steps;
}

function ensureTrackingTimelineStyles() {
    if (document.getElementById("jhTrackingTimelineStateStyles")) return;

    const style = document.createElement("style");
    style.id = "jhTrackingTimelineStateStyles";

    style.textContent = `
        .track-timeline.has-warning .track-step:nth-child(n+5)::before,
        .track-timeline.has-warning .track-step:nth-child(n+5)::after {
            background-color: #f59e0b !important;
            border-color: #f59e0b !important;
        }

        .track-timeline .track-step.is-warning .track-node {
            color: #fff !important;
            background: #f59e0b !important;
            border-color: #f59e0b !important;
            box-shadow: 0 0 0 4px rgba(245,158,11,.14);
        }

        .track-timeline .track-step.is-warning .track-step-title {
            color: #fbbf24 !important;
        }

        .track-timeline .track-step.is-cancelled .track-node {
            color: #fff !important;
            background: #ef4444 !important;
            border-color: #ef4444 !important;
        }
    `;

    document.head.appendChild(style);
}

/* =========================================================
   MY ORDERS LIST (D1 ORDER WORKER + LEGACY FIRESTORE)
========================================================= */

async function fetchD1OrdersList() {
    if (!state.user) return [];
    const token = await state.user.getIdToken();
    const res = await fetch(`${ORDER_API_URL}/api/orders`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
        throw new Error(data.message || "Could not load orders from Order API.");
    }
    return (data.orders || []).map((row) => normalizeD1Order(row));
}

async function fetchD1OrderDetail(orderId) {
    if (!state.user) return null;
    const token = await state.user.getIdToken();
    const res = await fetch(`${ORDER_API_URL}/api/orders/${encodeURIComponent(orderId)}`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.order) {
        return null;
    }
    return normalizeD1Order(data.order, data);
}

async function renderUserOrders(uid) {
    const container = document.getElementById("realOrdersContainer");
    if (!container) return;

    try {
        const [d1Result, fsResult] = await Promise.allSettled([
            fetchD1OrdersList(),
            getDocs(query(collection(db, "orders"), where("userId", "==", uid)))
        ]);

        const d1Orders = d1Result.status === "fulfilled" ? d1Result.value : [];
        if (d1Result.status === "rejected") {
            console.warn("D1 orders fetch warning:", d1Result.reason);
        }

        const seenIds = new Set(d1Orders.map((o) => o.id));
        const legacyOrders = [];

        if (fsResult.status === "fulfilled") {
            fsResult.value.forEach((orderDoc) => {
                if (seenIds.has(orderDoc.id)) return;
                const data = orderDoc.data();
                const created = parseDateSafe(data.createdAt) || new Date();
                legacyOrders.push({
                    id: orderDoc.id,
                    orderNumber: orderDoc.id.substring(0, 8).toUpperCase(),
                    _source: "firestore",
                    created,
                    ...data
                });
            });
        }

        const orders = [...d1Orders, ...legacyOrders];
        orders.sort((a, b) => b.created.getTime() - a.created.getTime());

        updateBadgeCount("ordersCountBadge", orders.length);

        if (!orders.length) {
            state.orders = [];
            container.innerHTML = `
                <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
                    <i class="ri-box-3-line empty-icon"></i>
                    <h3>No orders yet</h3>
                    <p>When you place an order on Johar Horizons, your order history will appear here.</p>
                    <a href="products.html" class="btn btn-primary mt-12">Explore Products</a>
                </div>`;
            return;
        }

        await Promise.all(orders.map((order) => hydrateOrderItems(order)));
        state.orders = orders;

        container.innerHTML = orders
            .map((order) => {
                const statusMeta = getStatusMeta(order.status);
                const items = order._hydratedItems || extractOrderItems(order);
                const primary = items[0];
                const extraCount = items.length > 1 ? items.length - 1 : 0;
                const imgSrc =
                    primary?.resolvedImage || resolveProductImage(primary?.image) || FALLBACK_PRODUCT;
                const totalCount = Number(
                    order.itemsCount || items.reduce((sum, it) => sum + (it.qty || 1), 0) || 1
                );
                const displayId = order.orderNumber || order.id.substring(0, 8).toUpperCase();

                return `
                    <article class="glass-panel order-custom-card" data-order-id="${esc(order.id)}" role="button" tabindex="0">
                        <div class="order-custom-header">
                            <span class="order-id-txt">#${esc(displayId)}</span>
                            <span class="order-status-pill ${statusMeta.pillClass}">${esc(statusMeta.label)}</span>
                        </div>

                        <div class="order-card-media">
                            <img src="${esc(imgSrc)}" alt="${esc(primary?.name || "Ordered Product")}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_PRODUCT}'">
                            ${extraCount > 0 ? `<span class="order-extra-count">+${extraCount} more</span>` : ""}
                        </div>

                        <h3 class="order-card-title">${esc(primary?.name || `Total Items: ${totalCount}`)}</h3>
                        <p class="order-card-sub">Total Items: ${totalCount} &bull; Placed on: ${esc(order.created.toLocaleDateString("en-IN"))}</p>

                        <div class="order-custom-footer">
                            <span class="order-card-price">₹${Number(order.totalPrice || order.total || 0).toLocaleString("en-IN")}</span>
                            <span class="order-track-hint">Track <i class="ri-arrow-right-s-line"></i></span>
                        </div>
                    </article>`;
            })
            .join("");

        container.querySelectorAll(".order-custom-card").forEach((card) => {
            const openDetail = () => {
                const id = card.dataset.orderId;
                if (id) window.location.hash = `#order/${encodeURIComponent(id)}`;
            };
            card.addEventListener("click", openDetail);
            card.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openDetail();
                }
            });
        });

        if (window.location.hash.startsWith("#order/") && state.activeOrderId) {
            renderOrderDetailView(state.activeOrderId);
        }
    } catch (error) {
        console.error("Order fetch error:", error);
        container.innerHTML = `
            <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
                <i class="ri-error-warning-line empty-icon"></i>
                <p>Could not load your orders right now.</p>
            </div>`;
    }
}

/* =========================================================
   ORDER DETAIL & TRACKING VIEW
========================================================= */

async function renderOrderDetailView(orderId) {
    ensureTrackingTimelineStyles();
    const container = document.getElementById("orderDetailContainer");
    const heading = document.getElementById("trackOrderHeading");
    const statusPill = document.getElementById("trackOrderStatusPill");
    if (!container) return;

    let order = state.orders.find((o) => o.id === orderId || o.orderNumber === orderId);

    if (state.user && (!order || (order._source === "d1" && !order._detailLoaded))) {
        container.innerHTML = `
            <div class="empty-state glass-panel">
                <i class="ri-loader-4-line ri-spin empty-icon"></i>
                <p>Loading order details...</p>
            </div>`;
        try {
            const d1Detail = await fetchD1OrderDetail(orderId);
            if (d1Detail) {
                order = d1Detail;
                const idx = state.orders.findIndex((o) => o.id === d1Detail.id);
                if (idx >= 0) state.orders[idx] = d1Detail;
                else state.orders.unshift(d1Detail);
            } else if (!order) {
                const snap = await getDoc(doc(db, "orders", orderId));
                if (snap.exists() && snap.data().userId === state.user.uid) {
                    const data = snap.data();
                    order = {
                        id: snap.id,
                        orderNumber: snap.id.substring(0, 8).toUpperCase(),
                        _source: "firestore",
                        created: parseDateSafe(data.createdAt) || new Date(),
                        ...data
                    };
                }
            }
        } catch (err) {
            console.error("Single order fetch error:", err);
        }
    }

    if (!order) {
        if (heading) heading.textContent = "Order Not Found";
        container.innerHTML = `
            <div class="empty-state glass-panel">
                <i class="ri-file-warning-line empty-icon"></i>
                <h3>Order not found</h3>
                <p>We couldn't find details for this order.</p>
                <button type="button" class="btn btn-primary mt-12" id="backToOrdersFallback">Back to My Orders</button>
            </div>`;
        document.getElementById("backToOrdersFallback")?.addEventListener("click", () => navigateTo("my-orders"));
        return;
    }

    const items = await hydrateOrderItems(order);
    const displayId = order.orderNumber || order.id.substring(0, 8).toUpperCase();
    const statusMeta = getStatusMeta(order.status);
    const steps = buildTrackingSteps(order, statusMeta);

    if (heading) heading.textContent = `Order #${displayId}`;
    if (statusPill) {
        statusPill.textContent = statusMeta.label;
        statusPill.className = `order-status-pill ${statusMeta.pillClass}`;
    }

    const defaultAddr = state.addresses.find((a) => a.isDefault) || state.addresses[0] || null;
    const rawAddr = order.shippingAddress || order.deliveryAddress || order.address;
    let addrName = order.customerName || state.profile.name || "Customer";
    let addrPhone = order.phone || order.customerPhone || state.profile.phone || "";
    let addrText = "";

    if (rawAddr && typeof rawAddr === "object") {
        addrName = rawAddr.fullName || addrName;
        addrPhone = rawAddr.phone || addrPhone;
        addrText = formatAddressOneLine(rawAddr);
    } else if (typeof rawAddr === "string" && rawAddr.trim()) {
        addrText = rawAddr.trim();
    } else if (defaultAddr) {
        addrName = defaultAddr.fullName || addrName;
        addrPhone = defaultAddr.phone || addrPhone;
        addrText = formatAddressOneLine(defaultAddr);
    } else {
        addrText = "No delivery address recorded for this order.";
    }

    const totalPrice = Number(order.totalPrice || order.total || 0);
    const shippingFee = Number(order.shippingFee || order.deliveryCharge || 0);
    const discount = Number(order.discount || 0);
    const subtotal = Number(order.subtotal || Math.max(0, totalPrice - shippingFee + discount));
    const paymentMethod = order.paymentMethod || order.paymentMode || "Online / COD";
    const trackingCode = order.trackingId || order.awb || order.trackingNumber || "";
    const courierName = order.courier || order.courierPartner || "";

    container.innerHTML = `
        <!-- 1. TOP CARD: PRODUCT DETAILS + IMAGE -->
        <div class="od-card glass-panel">
            <div class="od-card-header">
                <h3 class="od-card-title"><i class="ri-shopping-bag-3-line"></i> Product Details</h3>
                <div style="display:flex;gap:8px;align-items:center;">
                    ${
                        order.canCancel
                            ? `<button type="button" class="btn btn-outline" id="cancelOrderBtn" style="padding:6px 12px;font-size:12px;border-color:#ff5c5c;color:#ff8080;">
                                   <i class="ri-close-circle-line"></i> Cancel Order
                               </button>`
                            : ""
                    }
                    <button type="button" class="od-copy-id" id="copyOrderIdBtn" title="Copy Order ID">
                        #${esc(displayId)} <i class="ri-file-copy-line"></i>
                    </button>
                </div>
            </div>

            <div class="od-items-list">
                ${items
                    .map((item) => {
                        const imgSrc =
                            item.resolvedImage || resolveProductImage(item.image) || FALLBACK_PRODUCT;
                        return `
                            <div class="od-item-row">
                                <div class="od-item-thumb">
                                    <img src="${esc(imgSrc)}" alt="${esc(item.name)}" onerror="this.onerror=null;this.src='${FALLBACK_PRODUCT}'">
                                </div>
                                <div class="od-item-info">
                                    <h4 class="od-item-name">${esc(item.name)}</h4>
                                    <div class="od-item-tags">
                                        <span class="od-tag">Qty: ${item.qty}</span>
                                        ${item.size ? `<span class="od-tag">Size: ${esc(item.size)}</span>` : ""}
                                        ${item.color ? `<span class="od-tag">${esc(item.color)}</span>` : ""}
                                    </div>
                                    <div class="od-item-price-row">
                                        <span class="od-item-price">₹${Number(item.price || 0).toLocaleString("en-IN")}</span>
                                        ${
                                            item.productId
                                                ? `<a href="product-details.html?id=${encodeURIComponent(item.productId)}" class="od-view-product-link">View Product <i class="ri-external-link-line"></i></a>`
                                                : ""
                                        }
                                    </div>
                                </div>
                            </div>`;
                    })
                    .join("")}
            </div>
        </div>

        <!-- 2. MIDDLE CARD: ORDER TRACKING TIMELINE -->
        <div class="od-card glass-panel">
            <div class="od-card-header">
                <h3 class="od-card-title"><i class="ri-map-pin-time-line"></i> Tracking Details</h3>
                <span class="track-step-date">Ordered ${esc(formatDateTime(order.created))}</span>
            </div>

            ${
                trackingCode || courierName
                    ? `
                <div class="od-courier-banner">
                    <div>
                        <span>Courier Partner: </span>
                        <strong>${esc(courierName || "Standard Delivery")}</strong>
                    </div>
                    ${
                        trackingCode
                            ? `<button type="button" class="od-copy-id" id="copyTrackingBtn">
                                   AWB: ${esc(trackingCode)} <i class="ri-file-copy-line"></i>
                               </button>`
                            : ""
                    }
                </div>`
                    : ""
            }

            <ol class="track-timeline${statusMeta.warning ? " has-warning" : ""}">
                ${steps
                    .map(
                        (step) => `
                        <li class="track-step ${step.state}">
                            <span class="track-node"><i class="${step.icon}"></i></span>
                            <div class="track-content">
                                <div class="track-step-head">
                                    <h4 class="track-step-title">${esc(step.title)}</h4>
                                    ${step.date ? `<span class="track-step-date">${esc(step.date)}</span>` : ""}
                                </div>
                                <p class="track-step-desc">${esc(step.desc)}</p>
                            </div>
                        </li>`
                    )
                    .join("")}
            </ol>
        </div>

        <!-- 3. BOTTOM GRID: DELIVERY ADDRESS & PRICE SUMMARY -->
        <div class="od-meta-grid">
            <div class="od-card glass-panel">
                <div class="od-card-header">
                    <h3 class="od-card-title"><i class="ri-map-pin-2-line"></i> Delivery Address</h3>
                </div>
                <div class="od-address-block">
                    <strong>${esc(addrName)}</strong>
                    <div>${esc(addrText)}</div>
                    ${addrPhone ? `<div style="margin-top:6px;color:#d6dfdc;"><i class="ri-phone-line" style="color:var(--green);"></i> ${esc(addrPhone)}</div>` : ""}
                </div>
            </div>

            <div class="od-card glass-panel">
                <div class="od-card-header">
                    <h3 class="od-card-title"><i class="ri-bill-line"></i> Payment Summary</h3>
                </div>
                <div class="od-summary-rows">
                    <div class="od-summary-row">
                        <span>Items Subtotal</span>
                        <strong>₹${subtotal.toLocaleString("en-IN")}</strong>
                    </div>
                    <div class="od-summary-row">
                        <span>Delivery</span>
                        <strong>${shippingFee > 0 ? `₹${shippingFee.toLocaleString("en-IN")}` : "FREE"}</strong>
                    </div>
                    ${
                        discount > 0
                            ? `<div class="od-summary-row">
                                   <span>Discount</span>
                                   <strong style="color:var(--green);">-₹${discount.toLocaleString("en-IN")}</strong>
                               </div>`
                            : ""
                    }
                    <div class="od-summary-row">
                        <span>Payment Mode</span>
                        <strong>${esc(paymentMethod)}</strong>
                    </div>
                    <div class="od-summary-row od-total">
                        <span>Total</span>
                        <strong>₹${totalPrice.toLocaleString("en-IN")}</strong>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.getElementById("cancelOrderBtn")?.addEventListener("click", () => {
        openCancelOrderModal(order);
    });

    document.getElementById("copyOrderIdBtn")?.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(displayId);
            showToast("Order ID copied!");
        } catch {
            showToast("Could not copy Order ID.", true);
        }
    });

    document.getElementById("copyTrackingBtn")?.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(trackingCode);
            showToast("Tracking ID copied!");
        } catch {
            showToast("Could not copy Tracking ID.", true);
        }
    });
}

/* =========================================================
   WISHLIST
========================================================= */

async function renderUserWishlist(uid) {
    const container = document.getElementById("realWishlistContainer");
    if (!container) return;

    try {
        const snapshot = await getDocs(query(collection(db, "wishlist"), where("userId", "==", uid)));
        updateBadgeCount("wishlistCountBadge", snapshot.size);

        if (snapshot.empty) {
            container.innerHTML = `
                <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
                    <i class="ri-heart-3-line empty-icon"></i>
                    <h3>Your wishlist is empty</h3>
                    <p>Save your favorite Johar Horizons gear here to quickly add it to your cart later.</p>
                    <a href="products.html" class="btn btn-primary mt-12">Browse Store</a>
                </div>`;
            return;
        }

        container.innerHTML = "";
        snapshot.forEach((itemDoc) => {
            const item = itemDoc.data();
            const image = resolveProductImage(item) || FALLBACK_PRODUCT;
            container.insertAdjacentHTML(
                "beforeend",
                `
                <article class="product-card glass-panel">
                    <button type="button" class="fav-icon profile-remove-wishlist" data-wishlist-id="${esc(itemDoc.id)}" aria-label="Remove from wishlist">
                        <i class="ri-heart-fill"></i>
                    </button>
                    <a class="product-img" href="product-details.html?id=${encodeURIComponent(item.productId || "")}">
                        <img src="${esc(image)}" alt="${esc(item.name || "Product")}" style="width:100%;height:100%;object-fit:cover;border-radius:12px" onerror="this.onerror=null;this.src='${FALLBACK_PRODUCT}'">
                    </a>
                    <div class="product-details">
                        <div>
                            <h3>${esc(item.name || "Product")}</h3>
                            <p class="price">₹${Number(item.price || 0).toLocaleString("en-IN")}</p>
                        </div>
                        <button type="button" class="cart-add-btn profile-cart-add" data-product-id="${esc(item.productId || "")}" aria-label="Add to cart">
                            <i class="ri-shopping-cart-2-line"></i>
                        </button>
                    </div>
                </article>`
            );
        });

        container.querySelectorAll(".profile-remove-wishlist").forEach((button) => {
            button.onclick = async () => {
                try {
                    await deleteDoc(doc(db, "wishlist", button.dataset.wishlistId));
                    showToast("Removed from wishlist");
                    await renderUserWishlist(uid);
                } catch (error) {
                    console.error("Wishlist removal error:", error);
                    showToast("Could not remove item.", true);
                }
            };
        });

        container.querySelectorAll(".profile-cart-add").forEach((button) => {
            button.onclick = async () => {
                if (!button.dataset.productId) return;
                await window.addProductToCart?.(button.dataset.productId);
            };
        });
    } catch (error) {
        console.error("Wishlist fetch error:", error);
        container.innerHTML = `
            <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
                <i class="ri-error-warning-line empty-icon"></i>
                <p>Could not load your wishlist right now.</p>
            </div>`;
    }
}

/* =========================================================
   ACCOUNT SETTINGS POPULATION
========================================================= */

function populateSettings(user, data) {
    const providerIds = (user.providerData || []).map((p) => p.providerId);
    const hasPasswordProvider = providerIds.includes("password");
    const providerLabel = providerIds.includes("google.com")
        ? hasPasswordProvider
            ? "Google & Email"
            : "Google"
        : "Email & Password";

    const providerEl = document.getElementById("settingsProvider");
    const createdEl = document.getElementById("settingsCreated");
    const uidEl = document.getElementById("settingsUid");
    const resetBtn = document.getElementById("resetPasswordBtn");
    const resetHelp = document.getElementById("passwordResetHelp");
    const updatesToggle = document.getElementById("orderUpdatesToggle");

    if (providerEl) providerEl.textContent = providerLabel;
    if (createdEl) {
        const dt = user.metadata?.creationTime ? new Date(user.metadata.creationTime) : null;
        createdEl.textContent = dt
            ? dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "—";
    }
    if (uidEl) uidEl.textContent = user.uid.slice(0, 12).toUpperCase();

    if (resetBtn && resetHelp && !hasPasswordProvider) {
        resetHelp.textContent =
            "Your account uses Google Sign-In. Manage your password in your Google Account settings.";
        resetBtn.disabled = true;
        resetBtn.style.opacity = "0.55";
        resetBtn.style.cursor = "not-allowed";
    }

    if (updatesToggle) {
        updatesToggle.checked = data.preferences?.orderUpdates !== false;
    }
}

/* =========================================================
   SHARED CHECKOUT ADDRESS API (REUSABLE BY script.js)
========================================================= */

window.JoharAddressBook = {
    getAll() {
        if (state.addresses.length > 0) return [...state.addresses];
        try {
            return JSON.parse(localStorage.getItem(STORAGE_ADDR_KEY) || "[]");
        } catch {
            return [];
        }
    },
    getDefault() {
        const list = this.getAll();
        return list.find((a) => a.isDefault) || list[0] || null;
    },
    getSelectedForCheckout() {
        const list = this.getAll();
        const savedId = localStorage.getItem(STORAGE_CHECKOUT_ADDR_KEY);
        return list.find((a) => a.id === savedId) || this.getDefault();
    },
    selectForCheckout(addressId) {
        localStorage.setItem(STORAGE_CHECKOUT_ADDR_KEY, addressId);
        return this.getSelectedForCheckout();
    },
    formatOneLine: formatAddressOneLine
};

/* =========================================================
   EVENT BINDINGS & BOOTSTRAP
========================================================= */

function bindStaticListeners() {
    document.querySelectorAll("[data-view-target]").forEach((btn) => {
        btn.addEventListener("click", () => navigateTo(btn.dataset.viewTarget));
    });

    window.addEventListener("hashchange", renderViewFromHash);

    document.getElementById("pfpUpload")?.addEventListener("change", handlePfpUpload);
    document.getElementById("editPfpUpload")?.addEventListener("change", handlePfpUpload);

    document.getElementById("updateProfileForm")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!state.user || !state.userRef) return;

        const button = document.getElementById("updateBtn");
        const original = button?.innerHTML || "Save Changes";
        if (button) {
            button.disabled = true;
            button.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> Saving...';
        }

        const name = document.getElementById("profileNameInput")?.value.trim() || "";
        const phone = document.getElementById("profilePhoneInput")?.value.trim() || "";

        if (!name) {
            showToast("Please enter your full name.", true);
            if (button) {
                button.disabled = false;
                button.innerHTML = original;
            }
            return;
        }

        try {
            await setDoc(state.userRef, { name, phone }, { merge: true });
            try {
                await updateProfile(state.user, { displayName: name });
            } catch (authErr) {
                console.warn("Auth displayName sync skipped:", authErr);
            }

            state.profile.name = name;
            state.profile.phone = phone;
            syncDisplayNameUI(name);
            showToast("Profile updated successfully!");
            navigateTo("overview");
        } catch (error) {
            console.error("Profile update error:", error);
            showToast("Error updating profile. Please try again.", true);
        } finally {
            if (button) {
                button.disabled = false;
                button.innerHTML = original;
            }
        }
    });

    document.getElementById("addNewAddressBtn")?.addEventListener("click", () => openAddressModal());

    document.getElementById("savedAddressesContainer")?.addEventListener("click", async (event) => {
        const btn = event.target.closest("[data-action]");
        if (!btn) return;

        const { action, id } = btn.dataset;
        if (action === "edit") {
            const target = state.addresses.find((a) => a.id === id);
            if (target) openAddressModal(target);
        } else if (action === "delete") {
            openDeleteModal(id);
        } else if (action === "default") {
            try {
                const updated = state.addresses.map((a) => ({
                    ...a,
                    isDefault: a.id === id,
                    updatedAt: a.id === id ? Date.now() : a.updatedAt
                }));
                await persistAddresses(updated);
                showToast("Default address updated!");
            } catch (error) {
                console.error("Set default error:", error);
                showToast("Could not update default address.", true);
            }
        }
    });

    document.getElementById("addressLabelChips")?.addEventListener("click", (event) => {
        const chip = event.target.closest(".label-chip");
        if (!chip) return;
        setSelectedLabelType(chip.dataset.labelType);
    });

    document.getElementById("addressForm")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!state.userRef) return;

        const isCustom = state.selectedLabelType === "Custom";
        const customLabel = document.getElementById("addrCustomLabel")?.value.trim() || "";
        const finalLabel = isCustom ? customLabel : state.selectedLabelType;

        if (!finalLabel) {
            showToast("Please enter a custom label name.", true);
            document.getElementById("addrCustomLabel")?.focus();
            return;
        }

        const saveBtn = document.getElementById("saveAddressBtn");
        const original = saveBtn?.innerHTML || "Save Address";
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> Saving...';
        }

        const existingId = document.getElementById("addrId").value.trim();
        const makeDefault =
            document.getElementById("addrIsDefault").checked || state.addresses.length === 0;

        const payload = {
            id: existingId || generateAddressId(),
            labelType: state.selectedLabelType,
            label: finalLabel,
            fullName: document.getElementById("addrFullName").value.trim(),
            phone: document.getElementById("addrPhone").value.trim(),
            street: document.getElementById("addrStreet").value.trim(),
            locality: document.getElementById("addrLocality").value.trim(),
            city: document.getElementById("addrCity").value.trim(),
            state: document.getElementById("addrState").value.trim(),
            pincode: document.getElementById("addrPincode").value.trim(),
            country: document.getElementById("addrCountry").value.trim() || "India",
            isDefault: makeDefault,
            createdAt: state.addresses.find((a) => a.id === existingId)?.createdAt || Date.now(),
            updatedAt: Date.now()
        };

        try {
            let nextList;
            if (existingId) {
                nextList = state.addresses.map((a) =>
                    a.id === existingId ? payload : makeDefault ? { ...a, isDefault: false } : a
                );
            } else {
                const base = makeDefault
                    ? state.addresses.map((a) => ({ ...a, isDefault: false }))
                    : [...state.addresses];
                nextList = [...base, payload];
            }

            await persistAddresses(nextList);
            closeAddressModal();
            showToast(existingId ? "Address updated!" : "Address added!");
        } catch (error) {
            console.error("Address save error:", error);
            showToast("Could not save address. Please try again.", true);
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = original;
            }
        }
    });

    document.getElementById("closeAddressModal")?.addEventListener("click", closeAddressModal);
    document.getElementById("cancelAddressModal")?.addEventListener("click", closeAddressModal);
    document.getElementById("addressModal")?.addEventListener("click", (e) => {
        if (e.target.id === "addressModal") closeAddressModal();
    });

    document.getElementById("closeDeleteModal")?.addEventListener("click", closeDeleteModal);
    document.getElementById("cancelDeleteModal")?.addEventListener("click", closeDeleteModal);
    document.getElementById("deleteConfirmModal")?.addEventListener("click", (e) => {
        if (e.target.id === "deleteConfirmModal") closeDeleteModal();
    });

    document.getElementById("confirmDeleteBtn")?.addEventListener("click", async () => {
        if (!state.pendingDeleteId) return;
        const btn = document.getElementById("confirmDeleteBtn");
        if (btn) btn.disabled = true;

        try {
            const remaining = state.addresses.filter((a) => a.id !== state.pendingDeleteId);
            await persistAddresses(remaining);
            closeDeleteModal();
            showToast("Address deleted.");
        } catch (error) {
            console.error("Address delete error:", error);
            showToast("Could not delete address.", true);
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        if (!document.getElementById("jhCancelOrderModal")?.hidden) closeCancelOrderModal();
        if (!document.getElementById("addressModal")?.hidden) closeAddressModal();
        if (!document.getElementById("deleteConfirmModal")?.hidden) closeDeleteModal();
    });

    document.getElementById("resetPasswordBtn")?.addEventListener("click", async () => {
        if (!state.user?.email) return;
        const btn = document.getElementById("resetPasswordBtn");
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="ri-loader-4-line ri-spin"></i> Sending...';

        try {
            await sendPasswordResetEmail(auth, state.user.email);
            showToast(`Password reset email sent to ${state.user.email}`);
        } catch (error) {
            console.error("Reset password error:", error);
            showToast("Could not send password reset email.", true);
        } finally {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    });

    document.getElementById("orderUpdatesToggle")?.addEventListener("change", async (event) => {
        if (!state.userRef) return;
        const enabled = event.target.checked;
        try {
            await setDoc(
                state.userRef,
                { preferences: { ...(state.profile.preferences || {}), orderUpdates: enabled } },
                { merge: true }
            );
            state.profile.preferences = { ...(state.profile.preferences || {}), orderUpdates: enabled };
            showToast("Preferences saved.");
        } catch (error) {
            console.error("Preference save error:", error);
            event.target.checked = !enabled;
            showToast("Could not save preference.", true);
        }
    });

    const handleLogout = async (event) => {
        event.preventDefault();
        try {
            localStorage.removeItem(STORAGE_ADDR_KEY);
            localStorage.removeItem(STORAGE_CHECKOUT_ADDR_KEY);
        } catch {
            // ignore
        }
        await signOut(auth);
        location.href = "index.html";
    };

    document.getElementById("logoutBtnProfile")?.addEventListener("click", handleLogout);
    document.getElementById("settingsLogoutBtn")?.addEventListener("click", handleLogout);
}

document.addEventListener("DOMContentLoaded", () => {
    bindStaticListeners();
    renderViewFromHash();

    onAuthStateChanged(auth, async (user) => {
        if (!user) {
            location.href = "auth.html";
            return;
        }

        state.user = user;
        state.userRef = doc(db, "users", user.uid);

        try {
            const userDoc = await getDoc(state.userRef);
            const data = userDoc.exists() ? userDoc.data() : {};
            state.profile = data;

            const name = data.name || user.displayName || "Johar User";
            syncDisplayNameUI(name);
            document
                .getElementById("mainProfileEmail")
                ?.replaceChildren(document.createTextNode(user.email || ""));

            const nameInput = document.getElementById("profileNameInput");
            const phoneInput = document.getElementById("profilePhoneInput");
            const emailInput = document.getElementById("profileEmailInput");
            if (nameInput) nameInput.value = name;
            if (phoneInput) phoneInput.value = data.phone || "";
            if (emailInput) emailInput.value = user.email || "";

            setPfp(data.pfp || user.photoURL, user.email);

            state.addresses = normalizeAddresses(data, name, data.phone || "");
            syncAddressesToCache(state.addresses);
            renderSavedAddresses();
            populateSettings(user, data);

            await Promise.all([renderUserOrders(user.uid), renderUserWishlist(user.uid)]);
        } catch (error) {
            console.error("Profile load error:", error);
            showToast("Some profile details failed to load.", true);
        }
    });
});
