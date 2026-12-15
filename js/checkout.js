
import { auth, db } from "./config.js";

import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

import {
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";


/* =====================================================
   JOHAR HORIZONS — 3 STEP CHECKOUT
   Product variants are read from Firestore:
   products/{productId}
   sizes: ["M", "L"]
   colors: [{ name: "White", images: [] }]
===================================================== */

const $ = id => document.getElementById(id);

const money = value =>
  `₹${Number(value || 0).toLocaleString("en-IN")}`;

const esc = value =>
  String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));

const STORAGE_ITEMS = "jh_checkout_items";

const SHIPPING_FEE = 0;

let user = null;
let userData = {};
let addresses = [];
let items = [];
let total = 0;
let selectedAddressId = "";
let step = 1;


/* =====================================================
   NOTICE
===================================================== */

function notice(message, error = false) {
  $("checkoutNotice").hidden = false;
  $("checkoutNotice").textContent = message;

  $("checkoutNotice").classList.toggle(
    "error",
    error
  );
}


/* =====================================================
   ADDRESS HELPERS
===================================================== */

function addressText(address) {
  return [
    address.street,
    address.locality,
    address.city,
    address.state,
    address.pincode,
    address.country
  ].filter(Boolean).join(", ");
}


/* =====================================================
   CART / CHECKOUT STORAGE
===================================================== */

function getCheckoutItems() {
  try {
    const data = JSON.parse(
      localStorage.getItem(STORAGE_ITEMS) || "[]"
    );

    return Array.isArray(data) ? data : [];

  } catch {
    return [];
  }
}

function saveItems() {
  localStorage.setItem(
    STORAGE_ITEMS,
    JSON.stringify(items)
  );
}


/* =====================================================
   PRODUCT VARIANTS — FIRESTORE
===================================================== */

/*
  Admin Panel currently saves product variants as:

  product.sizes = ["M", "L", "XL"]

  product.colors = [
    { name: "White", images: [...] },
    { name: "Black", images: [...] }
  ]

  Checkout fetches the actual product document.
*/

function normalizeSizes(raw) {
  if (!Array.isArray(raw)) return [];

  return [...new Set(
    raw
      .map(size => {
        if (typeof size === "string") {
          return size.trim();
        }

        return String(
          size?.name || size?.label || ""
        ).trim();
      })
      .filter(Boolean)
  )];
}


function normalizeColors(raw) {
  if (!Array.isArray(raw)) return [];

  return [...new Set(
    raw
      .map(color => {
        if (typeof color === "string") {
          return color.trim();
        }

        return String(
          color?.name || color?.label || ""
        ).trim();
      })
      .filter(Boolean)
  )];
}


/*
  Load each cart item's product document.

  productId is preferred.
  Existing cart items may use id instead.
*/

async function loadProductVariants() {
  const productCache = new Map();

  for (const item of items) {
    const productId = String(
      item.productId || item.id || ""
    ).trim();

    if (!productId) {
      item.availableSizes = [];
      item.availableColors = [];
      item.productStock = null;
      continue;
    }

    try {
      let product = productCache.get(productId);

      if (!product) {
        const snapshot = await getDoc(
          doc(db, "products", productId)
        );

        if (!snapshot.exists()) {
          console.warn(
            "Checkout product not found:",
            productId
          );

          item.availableSizes = [];
          item.availableColors = [];
          item.productStock = null;

          continue;
        }

        product = snapshot.data();

        productCache.set(
          productId,
          product
        );
      }

      /*
        These are the exact variant fields
        used by the current Admin Panel.
      */

      item.availableSizes =
        normalizeSizes(product.sizes);

      item.availableColors =
        normalizeColors(product.colors);

      item.productStock =
        product.stock === null ||
        product.stock === undefined ||
        product.stock === ""
          ? null
          : Number(product.stock);

      /*
        If current selection is no longer available,
        select the first available option.
      */

      if (item.availableSizes.length) {
        if (
          !item.availableSizes.includes(
            String(item.size || "")
          )
        ) {
          item.size = item.availableSizes[0];
        }
      } else {
        item.size = null;
      }

      if (item.availableColors.length) {
        if (
          !item.availableColors.includes(
            String(item.color || "")
          )
        ) {
          item.color = item.availableColors[0];
        }
      } else {
        item.color = null;
      }

      /*
        If stock is limited, don't allow quantity
        to exceed the available stock.
      */

      if (
        Number.isFinite(item.productStock) &&
        item.productStock > 0
      ) {
        item.quantity = Math.min(
          Math.max(1, Number(item.quantity || 1)),
          item.productStock
        );
      }

    } catch (error) {
      console.error(
        "Could not load product variants:",
        productId,
        error
      );

      item.availableSizes = [];
      item.availableColors = [];
      item.productStock = null;
    }
  }

  saveItems();
}


/* =====================================================
   PRICE CALCULATION
===================================================== */

function calculateTotal() {
  total = items.reduce((sum, item) => {
    const price = Math.max(
      0,
      Number(item.price || 0)
    );

    const quantity = Math.max(
      1,
      Number(item.quantity || 1)
    );

    return sum + price * quantity;

  }, 0);

  return total;
}


/* =====================================================
   QUANTITY OPTIONS
===================================================== */

function getQuantityLimit(item) {
  const stock = Number(item.productStock);

  if (
    Number.isFinite(stock) &&
    stock > 0
  ) {
    return stock;
  }

  /*
    If stock isn't configured,
    allow customer-entered quantity.
  */

  return 999;
}


function quantityOptions(item) {
  const limit = getQuantityLimit(item);

  return [1, 2, 3, 5]
    .filter(quantity => quantity <= limit);
}


/* =====================================================
   VARIANT CONTROL HTML
===================================================== */

function renderVariantControl(
  index,
  label,
  values,
  selected,
  type
) {
  /*
    No available options:
    don't show the variant section.
  */

  if (!values.length) {
    return "";
  }

  /*
    Only one available option:
    show the value directly.
    No dropdown.
  */

  if (values.length === 1) {
    return `
      <label class="variant-field">
        ${esc(label)}

        <input
          class="variant-select"
          value="${esc(values[0])}"
          readonly
        >
      </label>
    `;
  }

  /*
    Multiple available options:
    show dropdown.
  */

  return `
    <label class="variant-field">
      ${esc(label)}

      <select
        class="variant-select"
        data-${type}="${index}"
      >
        ${values.map(value => `
          <option
            value="${esc(value)}"
            ${value === selected ? "selected" : ""}
          >
            ${esc(value)}
          </option>
        `).join("")}
      </select>
    </label>
  `;
}


/* =====================================================
   QUANTITY CONTROL HTML
===================================================== */

function renderQuantityControl(item, index) {
  const quantity = Math.max(
    1,
    Number(item.quantity || 1)
  );

  const limit = getQuantityLimit(item);

  const standardOptions = quantityOptions(item);

  const isCustom =
    !standardOptions.includes(quantity);

  return `
    <label class="quantity-field">
      Quantity

      <select
        class="qty-select"
        data-qty-select="${index}"
      >
        ${standardOptions.map(value => `
          <option
            value="${value}"
            ${!isCustom && value === quantity ? "selected" : ""}
          >
            ${value}
          </option>
        `).join("")}

        <option
          value="custom"
          ${isCustom ? "selected" : ""}
        >
          Custom quantity
        </option>
      </select>
    </label>

    <label
      class="custom-quantity-field"
      data-custom-wrap="${index}"
      ${isCustom ? "" : "hidden"}
    >
      Enter quantity

      <input
        type="number"
        class="custom-qty-input"
        data-custom-qty="${index}"
        min="1"
        max="${limit}"
        value="${isCustom ? quantity : ""}"
        placeholder="Enter quantity"
      >

      ${
        Number.isFinite(item.productStock) &&
        item.productStock > 0
          ? `<small>Available stock: ${item.productStock}</small>`
          : ""
      }
    </label>
  `;
}


/* =====================================================
   RENDER ORDER ITEMS
===================================================== */

function renderItems() {
  const box = $("checkoutItems");
  const paymentBox = $("paymentItems");

  if (!items.length) {
    box.innerHTML = `
      <p class="muted">
        No checkout items found.
        Return to the shop and try again.
      </p>
    `;

    $("orderContinue").disabled = true;
    return;
  }

  calculateTotal();

  box.innerHTML = items.map((item, index) => {
    const colors =
      Array.isArray(item.availableColors)
        ? item.availableColors
        : [];

    const sizes =
      Array.isArray(item.availableSizes)
        ? item.availableSizes
        : [];

    const quantityControl =
      renderQuantityControl(item, index);

    const colorControl =
      renderVariantControl(
        index,
        "Colour",
        colors,
        item.color,
        "color"
      );

    const sizeControl =
      renderVariantControl(
        index,
        "Size",
        sizes,
        item.size,
        "size"
      );

    return `
      <article class="checkout-item">

        <img
          src="${esc(item.image || "")}"
          alt=""
          onerror="this.style.visibility='hidden'"
        >

        <div class="checkout-item-info">

          <strong>
            ${esc(item.name || "Product")}
          </strong>

          <small>
            Unit price: ${money(item.price)}
          </small>

          <div class="item-controls">

            ${quantityControl}

            ${colorControl}

            ${sizeControl}

          </div>

        </div>

        <span class="line-price">
          ${money(
            Number(item.price || 0) *
            Math.max(1, Number(item.quantity || 1))
          )}
        </span>

      </article>
    `;
  }).join("");


  /*
    Payment step order summary.
  */

  paymentBox.innerHTML = items.map(item => `
    <article class="checkout-item">

      <img
        src="${esc(item.image || "")}"
        alt=""
        onerror="this.style.visibility='hidden'"
      >

      <div>
        <strong>
          ${esc(item.name || "Product")}
        </strong>

        <small>
          ${
            [
              item.color && `Colour: ${item.color}`,
              item.size && `Size: ${item.size}`,
              `Qty: ${item.quantity}`
            ]
              .filter(Boolean)
              .map(esc)
              .join(" · ")
          }
        </small>
      </div>

      <span class="line-price">
        ${money(
          Number(item.price || 0) *
          Math.max(1, Number(item.quantity || 1))
        )}
      </span>

    </article>
  `).join("");


  /* Quantity dropdown */

  box.querySelectorAll(
    "[data-qty-select]"
  ).forEach(select => {
    select.addEventListener("change", () => {
      const index = Number(
        select.dataset.qtySelect
      );

      const customWrap = box.querySelector(
        `[data-custom-wrap="${index}"]`
      );

      if (select.value === "custom") {
        customWrap.hidden = false;

        const customInput = box.querySelector(
          `[data-custom-qty="${index}"]`
        );

        customInput.focus();

        if (!customInput.value) {
          customInput.value =
            items[index].quantity || 1;
        }

        return;
      }

      customWrap.hidden = true;

      items[index].quantity =
        Number(select.value);

      saveItems();
      renderItems();
    });
  });


  /* Custom quantity input */

  box.querySelectorAll(
    "[data-custom-qty]"
  ).forEach(input => {
    input.addEventListener("change", () => {
      const index = Number(
        input.dataset.customQty
      );

      const limit =
        getQuantityLimit(items[index]);

      let quantity = Math.floor(
        Number(input.value) || 1
      );

      quantity = Math.max(1, quantity);
      quantity = Math.min(limit, quantity);

      items[index].quantity = quantity;

      input.value = quantity;

      saveItems();
      renderItems();
    });
  });


  /* Colour dropdown */

  box.querySelectorAll(
    "[data-color]"
  ).forEach(select => {
    select.addEventListener("change", () => {
      const index = Number(
        select.dataset.color
      );

      items[index].color = select.value;

      saveItems();
      renderItems();
    });
  });


  /* Size dropdown */

  box.querySelectorAll(
    "[data-size]"
  ).forEach(select => {
    select.addEventListener("change", () => {
      const index = Number(
        select.dataset.size
      );

      items[index].size = select.value;

      saveItems();
      renderItems();
    });
  });


  /* Totals */

  $("subtotalStep2").textContent =
    money(total);

  $("subtotal").textContent =
    money(total);

  $("grandTotal").textContent =
    money(total + SHIPPING_FEE);

  $("buttonTotal").textContent =
    money(total + SHIPPING_FEE);
}


/* =====================================================
   ADDRESS RENDER
===================================================== */

function renderAddresses() {
  const box = $("savedAddressList");

  if (!addresses.length) {
    box.innerHTML = `
      <p class="muted">
        No saved address yet.
        Add one below to continue.
      </p>
    `;

    selectedAddressId = "";

    $("addressContinue").disabled = true;

    return;
  }

  const selected =
    addresses.find(
      address => address.id === selectedAddressId
    ) ||
    addresses.find(address => address.isDefault) ||
    addresses[0];

  selectedAddressId = selected.id;

  box.innerHTML = addresses.map(address => `
    <label class="address-option">

      <input
        type="radio"
        name="deliveryAddress"
        value="${esc(address.id)}"
        ${address.id === selectedAddressId ? "checked" : ""}
      >

      <span>

        <strong>
          ${esc(address.label || "Address")}

          ${
            address.isDefault
              ? "<small> · DEFAULT</small>"
              : ""
          }
        </strong>

        <small>
          ${esc(address.fullName || "")}
          ·
          ${esc(address.phone || "")}

          <br>

          ${esc(addressText(address))}
        </small>

      </span>

    </label>
  `).join("");


  box.querySelectorAll(
    'input[name="deliveryAddress"]'
  ).forEach(radio => {
    radio.addEventListener("change", () => {
      selectedAddressId = radio.value;

      localStorage.setItem(
        "jh_selected_checkout_address_id",
        selectedAddressId
      );

      updateContinueButtons();
    });
  });

  updateContinueButtons();
}


/* =====================================================
   BUTTON VALIDATION
===================================================== */

function updateContinueButtons() {
  $("addressContinue").disabled =
    !user ||
    !items.length ||
    !addresses.some(
      address => address.id === selectedAddressId
    );
}


/* =====================================================
   STEP NAVIGATION
===================================================== */

function showStep(nextStep) {
  step = nextStep;

  document.querySelectorAll(
    "[data-step-panel]"
  ).forEach(panel => {
    panel.hidden =
      Number(panel.dataset.stepPanel) !== step;
  });

  document.querySelectorAll(
    "[data-step-indicator]"
  ).forEach(element => {
    const number = Number(
      element.dataset.stepIndicator
    );

    element.classList.toggle(
      "active",
      number === step
    );

    element.classList.toggle(
      "done",
      number < step
    );
  });


  if (step === 3) {
    const address = addresses.find(
      item => item.id === selectedAddressId
    );

    $("paymentAddress").innerHTML = address
      ? `
        <strong>
          ${esc(address.fullName || "")}
        </strong>

        <br>

        ${esc(address.phone || "")}

        <br>

        ${esc(addressText(address))}
      `
      : "Address not selected";

    renderItems();
  }

  $("checkoutNotice").hidden = true;

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}


/* =====================================================
   STEP BUTTONS
===================================================== */

$("addressContinue").addEventListener(
  "click",
  () => {
    if (
      !addresses.some(
        address => address.id === selectedAddressId
      )
    ) {
      notice(
        "Please select or add a delivery address first.",
        true
      );

      return;
    }

    showStep(2);
  }
);


$("orderContinue").addEventListener(
  "click",
  () => {
    if (!items.length) {
      notice(
        "Checkout has no items.",
        true
      );

      return;
    }

    saveItems();
    showStep(3);
  }
);


document.querySelectorAll(
  "[data-go-step]"
).forEach(button => {
  button.addEventListener("click", () => {
    showStep(
      Number(button.dataset.goStep)
    );
  });
});


/* =====================================================
   LOAD USER / ADDRESS
===================================================== */

async function loadUser(currentUser) {
  user = currentUser;

  if (!user) {
    notice(
      "Please sign in before checkout. Redirecting to login…",
      true
    );

    setTimeout(() => {
      location.href =
        "auth.html?redirect=checkout.html";
    }, 1000);

    return;
  }

  try {
    const snapshot = await getDoc(
      doc(db, "users", user.uid)
    );

    userData = snapshot.exists()
      ? snapshot.data()
      : {};

    addresses = Array.isArray(
      userData.addresses
    )
      ? userData.addresses
      : [];


    /* Legacy saved address */

    if (
      !addresses.length &&
      userData.address
    ) {
      addresses = [{
        id: "addr_legacy_default",
        label: "Saved address",
        fullName:
          userData.name ||
          user.displayName ||
          "",
        phone: userData.phone || "",
        street: userData.address,
        isDefault: true,
        country: "India"
      }];
    }


    selectedAddressId =
      localStorage.getItem(
        "jh_selected_checkout_address_id"
      ) ||
      addresses.find(
        address => address.isDefault
      )?.id ||
      addresses[0]?.id ||
      "";


    if (
      !addresses.some(
        address => address.id === selectedAddressId
      )
    ) {
      selectedAddressId =
        addresses.find(
          address => address.isDefault
        )?.id ||
        addresses[0]?.id ||
        "";
    }

    renderAddresses();
    updateContinueButtons();

  } catch (error) {
    console.error(
      "Checkout profile load failed:",
      error
    );

    notice(
      "Could not load saved addresses. Please reload or check account permissions.",
      true
    );
  }
}


/* =====================================================
   ADD NEW ADDRESS
===================================================== */

$("showNewAddress").addEventListener(
  "click",
  () => {
    $("newAddressForm").hidden =
      !$("newAddressForm").hidden;
  }
);


$("newAddressForm").addEventListener(
  "submit",
  async event => {
    event.preventDefault();

    if (!user) return;

    const form = event.currentTarget;
    const formData = new FormData(form);

    const makeDefault =
      formData.get("isDefault") === "on" ||
      !addresses.length;

    const freshAddress = {
      id: `addr_${crypto.randomUUID().slice(0, 12)}`,

      label: String(
        formData.get("label") || "Address"
      ).trim(),

      labelType: "Other",

      fullName: String(
        formData.get("fullName") || ""
      ).trim(),

      phone: String(
        formData.get("phone") || ""
      ).trim(),

      street: String(
        formData.get("street") || ""
      ).trim(),

      locality: String(
        formData.get("locality") || ""
      ).trim(),

      city: String(
        formData.get("city") || ""
      ).trim(),

      state: String(
        formData.get("state") || ""
      ).trim(),

      pincode: String(
        formData.get("pincode") || ""
      ).trim(),

      country: String(
        formData.get("country") || "India"
      ).trim(),

      isDefault: makeDefault,

      createdAt: Date.now(),
      updatedAt: Date.now()
    };


    if (!/^\d{6}$/.test(
      freshAddress.pincode
    )) {
      notice(
        "Enter a valid 6-digit PIN code.",
        true
      );

      return;
    }


    const nextAddresses = makeDefault
      ? addresses.map(address => ({
          ...address,
          isDefault: false
        }))
      : [...addresses];

    nextAddresses.push(freshAddress);


    try {
      const defaultAddress =
        nextAddresses.find(
          address => address.isDefault
        ) ||
        nextAddresses[0];

      await setDoc(
        doc(db, "users", user.uid),
        {
          addresses: nextAddresses,

          defaultAddressId:
            defaultAddress.id,

          address:
            addressText(defaultAddress)
        },
        { merge: true }
      );

      addresses = nextAddresses;

      selectedAddressId =
        freshAddress.id;

      localStorage.setItem(
        "jh_selected_checkout_address_id",
        freshAddress.id
      );

      form.reset();
      form.hidden = true;

      renderAddresses();
      updateContinueButtons();

      notice("Address saved to your account.");

    } catch (error) {
      console.error(
        "Address save failed:",
        error
      );

      notice(
        "Could not save address. Check Firestore users rules and try again.",
        true
      );
    }
  }
);


/* =====================================================
   JOHAR HORIZONS — RAZORPAY UPI CHECKOUT
===================================================== */

const ORDER_API_URL =
  "https://jh-order-api.dev-kumrekrishna.workers.dev";

const PAYMENT_API_URL =
  "https://jh-payment-api.dev-kumrekrishna.workers.dev";


/* Load Razorpay Checkout */

function loadRazorpayScript() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }

    const script = document.createElement("script");

    script.src =
      "https://checkout.razorpay.com/v1/checkout.js";

    script.onload = () => resolve(true);

    script.onerror = () => {
      reject(
        new Error("Razorpay checkout could not be loaded.")
      );
    };

    document.head.appendChild(script);
  });
}


/* Idempotency key */

function getUPIIdempotencyKey() {
  let key = sessionStorage.getItem(
    "jh_upi_idempotency_key"
  );

  if (!key) {
    key = crypto.randomUUID();

    sessionStorage.setItem(
      "jh_upi_idempotency_key",
      key
    );
  }

  return key;
}


/* Create UPI order through Order Worker */

async function createUPICheckout(address) {
  const token = await user.getIdToken();

  const checkoutItems = items.map(item => ({
    productId: String(
      item.productId || item.id || ""
    ).trim(),

    quantity: Math.max(
      1,
      Number(item.quantity || 1)
    ),

    color: item.color || null,
    size: item.size || null
  }));

  if (
    checkoutItems.some(item => !item.productId)
  ) {
    throw new Error(
      "A product ID is missing. Please refresh your cart."
    );
  }

  const idempotencyKey =
    getUPIIdempotencyKey();

  const response = await fetch(
    `${ORDER_API_URL}/api/upi/create`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
        "Idempotency-Key": idempotencyKey
      },

      body: JSON.stringify({
        items: checkoutItems,

        address: {
          fullName: address.fullName || "",
          phone: address.phone || "",
          street: address.street || "",
          locality: address.locality || "",
          city: address.city || "",
          state: address.state || "",
          pincode: address.pincode || "",
          country: address.country || "India"
        }
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    throw new Error(
      data.message || "Unable to create UPI order."
    );
  }

  return data;
}


/* Verify payment through Order Worker */

async function verifyUPICheckout(
  orderId,
  paymentResponse
) {
  const token = await user.getIdToken();

  const response = await fetch(
    `${ORDER_API_URL}/api/upi/verify`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },

      body: JSON.stringify({
        orderId,

        razorpay_order_id:
          paymentResponse.razorpay_order_id,

        razorpay_payment_id:
          paymentResponse.razorpay_payment_id,

        razorpay_signature:
          paymentResponse.razorpay_signature
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (
    !response.ok ||
    data.success !== true ||
    data.verified !== true ||
    data.paymentStatus !== "captured"
  ) {
    throw new Error(
      data.message ||
      "Payment verification is not complete."
    );
  }

  return data;
}


/* Start UPI payment */

async function startUPIPayment(address, button) {
  const originalButtonHTML = `
    Place order ·
    <span id="buttonTotal">
      ${money(total + SHIPPING_FEE)}
    </span>
  `;

  button.disabled = true;
  button.textContent = "Connecting to UPI…";

  try {
    await loadRazorpayScript();

    const checkout =
      await createUPICheckout(address);

    if (
      !checkout.keyId ||
      !checkout.razorpayOrder?.id
    ) {
      throw new Error(
        "Payment details were not returned by the server."
      );
    }

    const options = {
      key: checkout.keyId,

      amount: checkout.razorpayOrder.amount,

      currency:
        checkout.razorpayOrder.currency || "INR",

      name: "JOHAR HORIZONS",

      description:
        `Order ${checkout.orderNumber}`,

      order_id: checkout.razorpayOrder.id,

      prefill: {
        name: checkout.customer?.name || "",
        email: checkout.customer?.email || "",
        contact: checkout.customer?.contact || ""
      },

      notes: {
        order_number: checkout.orderNumber
      },

      theme: {
        color: "#F7E1CC"
      },

      handler: async function(paymentResponse) {
        button.disabled = true;
        button.textContent = "Verifying payment…";

        try {
          await verifyUPICheckout(
            checkout.orderId,
            paymentResponse
          );

          sessionStorage.removeItem(
            "jh_upi_idempotency_key"
          );

          localStorage.removeItem(
            STORAGE_ITEMS
          );

          notice(
            `Payment successful! Order ID: ${checkout.orderNumber}`
          );

          button.textContent = "Payment successful";

          setTimeout(() => {
            location.href =
              "profile.html#my-orders";
          }, 1600);

        } catch (error) {
          console.error(
            "UPI verification error:",
            error
          );

          notice(
            `${error.message} Order reference: ${checkout.orderNumber}. Please do not pay again until the payment status is confirmed.`,
            true
          );

          button.disabled = false;
          button.innerHTML = originalButtonHTML;
        }
      },

      modal: {
        ondismiss: function() {
          button.disabled = false;
          button.innerHTML = originalButtonHTML;

          notice(
            `Payment window closed. Pending order reference: ${checkout.orderNumber}. Check payment status before trying again.`,
            true
          );
        }
      }
    };

    const razorpay =
      new window.Razorpay(options);

    razorpay.on(
      "payment.failed",
      function(response) {
        console.error(
          "Razorpay payment failed:",
          response.error
        );

        button.disabled = false;
        button.innerHTML = originalButtonHTML;

        notice(
          response.error?.description ||
          "Payment failed. Check the order status before retrying.",
          true
        );
      }
    );

    razorpay.open();

  } catch (error) {
    console.error(
      "UPI checkout error:",
      error
    );

    notice(
      error.message || "Unable to start UPI payment.",
      true
    );

    button.disabled = false;
    button.innerHTML = originalButtonHTML;
  }
}


/* =====================================================
   PLACE COD ORDER
===================================================== */

$("placeOrderBtn").addEventListener(
  "click",
  async () => {
    if (!user || !items.length) return;

    const address = addresses.find(
      item => item.id === selectedAddressId
    );

    if (!address) {
      notice(
        "Select a delivery address first.",
        true
      );

      showStep(1);
      return;
    }


    const method =
      document.querySelector(
        'input[name="paymentMethod"]:checked'
      )?.value || "COD";


    /*
      UPI is not marked paid without
      secure payment verification.
    */

    if (method === "UPI") {
  await startUPIPayment(
    address,
    $("placeOrderBtn")
  );

  return;
}

    const button = $("placeOrderBtn");

    button.disabled = true;
    button.textContent = "Submitting order…";


    try {
      calculateTotal();

      const safeItems = items.map(item => ({
        productId: String(
          item.productId || item.id || ""
        ),

        name: String(
          item.name || "Product"
        ),

        price: Number(
          item.price || 0
        ),

        quantity: Math.max(
          1,
          Number(item.quantity || 1)
        ),

        image: String(
          item.image || ""
        ),

        color: item.color || null,
        size: item.size || null
      }));


      const order = {
        userId: user.uid,
        userEmail: user.email || "",

        items: safeItems,

        itemsCount: safeItems.reduce(
          (sum, item) =>
            sum + item.quantity,
          0
        ),

        subtotal: total,
        shippingFee: SHIPPING_FEE,

        totalPrice:
          total + SHIPPING_FEE,

        paymentMethod: "COD",
        paymentStatus: "COD_PENDING",

        status: "PROCESSING",

        shippingDetails: {
          ...address,
          address: addressText(address)
        },

        createdAt: serverTimestamp()
      };


      const orderReference = await addDoc(
        collection(db, "orders"),
        order
      );


      localStorage.removeItem(
        STORAGE_ITEMS
      );


      notice(
        `Order placed successfully! Order ID: ${orderReference.id.slice(0, 8).toUpperCase()}`
      );

      button.textContent = "Order placed";


      setTimeout(() => {
        location.href =
          "profile.html#my-orders";
      }, 1400);

    } catch (error) {
      console.error(
        "Order create failed:",
        error
      );

      notice(
        "Order could not be submitted. Please try again.",
        true
      );

      button.disabled = false;

      button.innerHTML = `
        Place order ·
        <span id="buttonTotal">
          ${money(total + SHIPPING_FEE)}
        </span>
      `;
    }
  }
);


/* =====================================================
   PAYMENT METHOD UI
===================================================== */

document.querySelectorAll(
  'input[name="paymentMethod"]'
).forEach(radio => {
  radio.addEventListener("change", () => {
    $("paymentHelp").textContent =
      radio.value === "UPI"
        ? "Online payment will continue only after secure gateway verification is connected."
        : "COD order will be submitted after final confirmation.";
  });
});


/* =====================================================
   INITIALIZE CHECKOUT
===================================================== */

async function initializeCheckout() {
  items = getCheckoutItems();

  if (!items.length) {
    renderItems();
    showStep(1);
    return;
  }

  /*
    Wait for Firestore product variants
    before rendering the order details.
  */

  await loadProductVariants();

  renderItems();
  showStep(1);
}

initializeCheckout();

onAuthStateChanged(
  auth,
  loadUser
);
