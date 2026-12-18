// js/script.js
// ============================================================
// JOHAR HUB - MAIN SCRIPT
// Works with <script src="js/script.js"></script>
// ============================================================

(function () {
    "use strict";

    // ============================================================
    // POPUP & EMPTY CART IMAGES (Yahan se ek jagah saari images change karein)
    // ============================================================
    const POPUP_IMAGES = {
        emptyCart: "assets/pop-up/empty-cart.png",
        loginRequired: "assets/pop-up/login-required.png",
        error: "assets/pop-up/something-is-wrong.png",
        success: "assets/pop-up/succeed.png"
    };
    window.JH_POPUP_IMAGES = POPUP_IMAGES;

    const FALLBACK_LOGO = "assets/logos/JH-Logo-V2-White.png";
    const FIREBASE_VERSION = "12.0.0";

    let auth = null;
    let db = null;
    let resolveStorageUrl = (value) => value || "";
    let addCacheBust = (value) => value || "";

    let onAuthStateChanged = null;
    let signOut = null;

    let doc = null;
    let getDoc = null;
    let setDoc = null;
    let deleteDoc = null;
    let collection = null;
    let onSnapshot = null;
    let getDocs = null;
    let query = null;
    let where = null;

    let unsubscribeCart = null;
    let unsubscribeProducts = null;

    let currentItems = [];
    let currentProducts = [];

    // ============================================================
    // BOOTSTRAP
    // ============================================================

    async function bootstrap() {
        try {
            const configModule = await import("./config.js");

            auth = configModule.auth;
            db = configModule.db;

            if (typeof configModule.resolveStorageUrl === "function") {
                resolveStorageUrl = configModule.resolveStorageUrl;
            }

            if (typeof configModule.addCacheBust === "function") {
                addCacheBust = configModule.addCacheBust;
            }

            const authModule = await import(
                `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`
            );

            const firestoreModule = await import(
                `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`
            );

            onAuthStateChanged = authModule.onAuthStateChanged;
            signOut = authModule.signOut;

            doc = firestoreModule.doc;
            getDoc = firestoreModule.getDoc;
            setDoc = firestoreModule.setDoc;
            deleteDoc = firestoreModule.deleteDoc;
            collection = firestoreModule.collection;
            onSnapshot = firestoreModule.onSnapshot;
            getDocs = firestoreModule.getDocs;
            query = firestoreModule.query;
            where = firestoreModule.where;

            initUI();
            initCart();
            initAuthState();
            initProducts();

            console.log("[JH] Johar Hub initialized successfully.");
        } catch (error) {
            console.error("[JH] Main script initialization failed:", error);
        }
    }

    // ============================================================
    // COMMON HELPERS
    // ============================================================

    function esc(value = "") {
        return String(value).replace(/[&<>'"]/g, (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            "'": "&#39;",
            '"': "&quot;"
        }[char]));
    }

    function safeStorageUrl(value) {
        if (!value) return "";
        const raw = String(value).trim();
        if (!raw) return "";

        try {
            const resolved = resolveStorageUrl(raw);
            return resolved || raw;
        } catch (error) {
            console.warn("[JH] Storage URL resolve failed:", raw, error);
            return raw;
        }
    }

    function cacheBustUrl(value) {
        if (!value) return "";
        try {
            return addCacheBust(value);
        } catch {
            const separator = value.includes("?") ? "&" : "?";
            return `${value}${separator}v=${Date.now()}`;
        }
    }

    function getProductImage(product) {
        if (!product) return "";

        const candidates = [
            ...(Array.isArray(product.images) ? product.images : []),
            product.image,
            product.imageUrl,
            product.imageURL,
            product.thumbnail,
            product.thumbnailUrl,
            product.pfp
        ];

        const image = candidates.find(
            (item) => typeof item === "string" && item.trim()
        );

        return safeStorageUrl(image || "");
    }

    function formatPrice(value) {
        const number = Number(value || 0);
        return `₹${number.toLocaleString("en-IN")}`;
    }

    // ============================================================
    // UI INITIALIZATION
    // ============================================================

    function initUI() {
        initMobileMenu();
        initHeroSlider();
        initProductSlider();
        initFloatingJSS();
        initEscapeKey();
    }

    // ============================================================
    // MOBILE MENU
    // ============================================================

    function initMobileMenu() {
        const menuBtn = document.querySelector(".mobile-menu-btn");
        const nav = document.querySelector(".header-nav");

        if (!menuBtn || !nav) return;
        if (menuBtn.dataset.jhMenuReady === "true") return;

        menuBtn.dataset.jhMenuReady = "true";

        if (!document.getElementById("jhMobileMenuRuntimeStyles")) {
            const style = document.createElement("style");
            style.id = "jhMobileMenuRuntimeStyles";

            style.textContent = `
                @media (max-width: 900px) {
                    .header-nav.jh-mobile-open {
                        display: flex !important;
                        visibility: visible !important;
                        opacity: 1 !important;
                        pointer-events: auto !important;
                    }

                    .header-nav.jh-mobile-open > a,
                    .header-nav.jh-mobile-open > .mobile-user-profile,
                    .header-nav.jh-mobile-open > .script-studio-bubble {
                        visibility: visible !important;
                        opacity: 1 !important;
                    }

                    .header-nav.jh-mobile-open > a {
                        display: flex !important;
                    }

                    .header-nav.jh-mobile-open .mobile-user-profile {
                        display: flex !important;
                    }

                    body.jh-menu-open {
                        overflow: hidden;
                    }
                }

                .mobile-menu-btn {
                    cursor: pointer;
                    user-select: none;
                }
            `;

            document.head.appendChild(style);
        }

        menuBtn.setAttribute("role", "button");
        menuBtn.setAttribute("tabindex", "0");
        menuBtn.setAttribute("aria-label", "Open menu");
        menuBtn.setAttribute("aria-expanded", "false");

        function setMenu(open) {
            nav.classList.toggle("mobile-active", open);
            nav.classList.toggle("jh-mobile-open", open);

            menuBtn.classList.toggle("ri-menu-line", !open);
            menuBtn.classList.toggle("ri-close-line", open);

            menuBtn.setAttribute("aria-expanded", String(open));
            menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");

            document.body.classList.toggle("jh-menu-open", open);
        }

        function toggleMenu(event) {
            event?.preventDefault();
            event?.stopPropagation();
            const isOpen = nav.classList.contains("jh-mobile-open");
            setMenu(!isOpen);
        }

        menuBtn.addEventListener("click", toggleMenu);

        menuBtn.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                toggleMenu(event);
            }
            if (event.key === "Escape") {
                setMenu(false);
            }
        });

        nav.querySelectorAll("a").forEach((link) => {
            link.addEventListener("click", () => {
                setMenu(false);
            });
        });

        const media = window.matchMedia("(max-width: 900px)");
        function handleBreakpoint(event) {
            if (!event.matches) setMenu(false);
        }

        if (typeof media.addEventListener === "function") {
            media.addEventListener("change", handleBreakpoint);
        } else if (typeof media.addListener === "function") {
            media.addListener(handleBreakpoint);
        }
    }

    // ============================================================
    // HERO SLIDER (3 Venture Background Images)
    // ============================================================

    function initHeroSlider() {
        const slides = Array.from(document.querySelectorAll(".hero-text.slide"));
        const bgSlides = Array.from(document.querySelectorAll(".hero-bg-slide"));
        const dots = Array.from(document.querySelectorAll(".hero-dots span"));
        const sidebarNums = Array.from(document.querySelectorAll(".hero-sidebar span:not(.line)"));

        if (!slides.length) return;

        let currentSlide = 0;
        let slideInterval = null;
        const AUTOPLAY_TIME = 5000;

        function showSlide(index) {
            if (index < 0) index = slides.length - 1;
            if (index >= slides.length) index = 0;

            slides.forEach((slide, i) => {
                slide.classList.toggle("active", i === index);
                slide.setAttribute("aria-hidden", i === index ? "false" : "true");
            });

            bgSlides.forEach((bg, i) => {
                bg.classList.toggle("active", i === index);
            });

            dots.forEach((dot, i) => {
                dot.classList.toggle("active", i === index);
                dot.setAttribute("aria-current", i === index ? "true" : "false");
            });

            sidebarNums.forEach((num, i) => {
                num.classList.toggle("active", i === index);
            });

            currentSlide = index;
        }

        function nextSlide() {
            showSlide((currentSlide + 1) % slides.length);
        }

        function previousSlide() {
            showSlide((currentSlide - 1 + slides.length) % slides.length);
        }

        function stopAutoplay() {
            if (slideInterval) {
                clearInterval(slideInterval);
                slideInterval = null;
            }
        }

        function startAutoplay() {
            stopAutoplay();
            if (slides.length > 1) {
                slideInterval = setInterval(nextSlide, AUTOPLAY_TIME);
            }
        }

        dots.forEach((dot, index) => {
            dot.setAttribute("role", "button");
            dot.setAttribute("tabindex", "0");
            dot.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                showSlide(index);
                startAutoplay();
            });
            dot.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    showSlide(index);
                    startAutoplay();
                }
            });
        });

        sidebarNums.forEach((num, index) => {
            num.setAttribute("role", "button");
            num.setAttribute("tabindex", "0");
            num.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                showSlide(index);
                startAutoplay();
            });
            num.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    showSlide(index);
                    startAutoplay();
                }
            });
        });

        document.addEventListener("keydown", (event) => {
            if (
                event.target &&
                typeof event.target.matches === "function" &&
                event.target.matches("input, textarea, select, [contenteditable='true']")
            ) {
                return;
            }
            if (event.key === "ArrowRight") {
                nextSlide();
                startAutoplay();
            }
            if (event.key === "ArrowLeft") {
                previousSlide();
                startAutoplay();
            }
        });

        document.addEventListener("visibilitychange", () => {
            if (document.hidden) stopAutoplay();
            else startAutoplay();
        });

        showSlide(0);
        startAutoplay();
    }

    // ============================================================
    // PRODUCT CAROUSEL (Fixed: Does not hijack button clicks)
    // ============================================================

    function initProductSlider() {
        const slider = document.querySelector(".products-grid");
        const section = document.querySelector(".products-carousel");
        if (!slider || !section) return;

        if (slider.dataset.sliderBound === "true") {
            slider._resetSlider?.();
            return;
        }
        slider.dataset.sliderBound = "true";

        let currentX = 0;
        let startX = 0;
        let startPosition = 0;
        let isPointerDown = false;
        let hasDragged = false;
        let suppressNextClick = false;
        let pointerId = null;
        let wheelLocked = false;

        slider.style.touchAction = "pan-y";

        function getStep() {
            const firstCard = slider.querySelector(".product-card");
            if (!firstCard) return 0;
            const cardWidth = firstCard.getBoundingClientRect().width;
            const styles = window.getComputedStyle(slider);
            const gap = parseFloat(styles.columnGap || styles.gap) || 0;
            return cardWidth + gap;
        }

        function getMaxPosition() {
            return Math.max(0, slider.scrollWidth - section.clientWidth);
        }

        function setPosition(position, animate = true) {
            const max = getMaxPosition();
            position = Math.max(-max, Math.min(0, position));
            currentX = position;

            slider.style.transition = animate
                ? "transform .45s cubic-bezier(.4,0,.2,1)"
                : "none";
            slider.style.transform = `translate3d(${currentX}px,0,0)`;
        }

        function snapToCard(direction) {
            const step = getStep();
            if (!step) return;
            const max = getMaxPosition();
            let nextPosition = direction === "next" ? currentX - step : currentX + step;
            nextPosition = Math.max(-max, Math.min(0, nextPosition));
            setPosition(nextPosition);
        }

        section.addEventListener(
            "wheel",
            (event) => {
                if (getMaxPosition() <= 0) return;
                event.preventDefault();
                if (wheelLocked) return;

                const delta =
                    Math.abs(event.deltaX) > Math.abs(event.deltaY)
                        ? event.deltaX
                        : event.deltaY;
                if (Math.abs(delta) < 10) return;

                wheelLocked = true;
                snapToCard(delta > 0 ? "next" : "previous");
                window.setTimeout(() => {
                    wheelLocked = false;
                }, 450);
            },
            { passive: false }
        );

        slider.addEventListener("pointerdown", (event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;

            // Cart / Wishlist buttons par click ko bilkul mat roko
            if (
                event.target.closest(
                    "button, [data-add-to-cart], [data-favorite], .fav-icon, .cart-add-btn, input, select, textarea"
                )
            ) {
                return;
            }

            isPointerDown = true;
            hasDragged = false;
            pointerId = event.pointerId;
            startX = event.clientX;
            startPosition = currentX;
        });

        slider.addEventListener("pointermove", (event) => {
            if (!isPointerDown || event.pointerId !== pointerId) return;

            const movement = event.clientX - startX;

            // Sirf 8px se zyada drag hone par hi pointer capture karo
            if (!hasDragged) {
                if (Math.abs(movement) < 8) return;
                hasDragged = true;
                slider.style.transition = "none";
                try {
                    slider.setPointerCapture(pointerId);
                } catch {}
            }

            let newPosition = startPosition + movement;
            const max = getMaxPosition();

            if (newPosition > 0) newPosition *= 0.25;
            if (newPosition < -max) {
                const extra = newPosition + max;
                newPosition = -max + extra * 0.25;
            }

            currentX = newPosition;
            slider.style.transform = `translate3d(${currentX}px,0,0)`;
        });

        function finishDrag(event) {
            if (!isPointerDown || event.pointerId !== pointerId) return;

            isPointerDown = false;
            const didDrag = hasDragged;
            hasDragged = false;

            if (didDrag) {
                const movement = currentX - startPosition;
                if (Math.abs(movement) >= 50) {
                    snapToCard(movement < 0 ? "next" : "previous");
                } else {
                    setPosition(startPosition);
                }

                suppressNextClick = true;
                setTimeout(() => {
                    suppressNextClick = false;
                }, 80);
            }

            pointerId = null;
        }

        slider.addEventListener("pointerup", finishDrag);
        slider.addEventListener("pointercancel", finishDrag);

        slider.addEventListener(
            "click",
            (event) => {
                if (suppressNextClick) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            },
            true
        );

        window.addEventListener("resize", () => {
            const max = getMaxPosition();
            if (Math.abs(currentX) > max) setPosition(-max, false);
        });

        slider._resetSlider = () => setPosition(0, false);
        setPosition(0, false);
    }

    // ============================================================
    // FIREBASE AUTH STATE (Single Clean Listener)
    // ============================================================

    function initAuthState() {
        if (!auth || typeof onAuthStateChanged !== "function") {
            console.error("[JH] Firebase Auth unavailable.");
            return;
        }

        const loginBtn = document.getElementById("loginBtn");
        const desktopUserBadge = document.getElementById("desktopUserBadge");
        const mobileAuthBlock = document.getElementById("mobileAuthBlock");
        const mobileLogoutBtn = document.getElementById("mobileLogoutBtn");
        const navLoginLink = document.getElementById("navLoginLink");

        onAuthStateChanged(auth, async (user) => {
            if (user) {
                if (loginBtn) loginBtn.style.display = "none";
                if (desktopUserBadge) desktopUserBadge.style.display = "flex";
                if (mobileAuthBlock) mobileAuthBlock.style.display = "flex";
                if (mobileLogoutBtn) mobileLogoutBtn.style.display = "block";
                if (navLoginLink) navLoginLink.style.display = "none";

                await renderUserHeader(user);
                restoreWishlistState();
            } else {
                if (loginBtn) loginBtn.style.display = "inline-flex";
                if (desktopUserBadge) desktopUserBadge.style.display = "none";
                if (mobileAuthBlock) mobileAuthBlock.style.display = "none";
                if (mobileLogoutBtn) mobileLogoutBtn.style.display = "none";
                if (navLoginLink) navLoginLink.style.display = "block";

                setDefaultProfile();
            }

            bindCartButtons();
            startCartListener(user);
        });

        if (mobileLogoutBtn && !mobileLogoutBtn.dataset.jhLogoutBound) {
            mobileLogoutBtn.dataset.jhLogoutBound = "1";
            mobileLogoutBtn.addEventListener("click", async (event) => {
                event.preventDefault();
                try {
                    await signOut(auth);
                    window.location.reload();
                } catch (error) {
                    console.error("[JH] Logout failed:", error);
                    window.showCustomPopup(
                        "Something Went Wrong",
                        "Could not log you out right now. Please try again.",
                        POPUP_IMAGES.error,
                        "Okay"
                    );
                }
            });
        }
    }

    async function renderUserHeader(user) {
        let userName = "Johar User";
        let pfpUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(
            user.email || "Johar User"
        )}&background=08fb8f&color=000`;

        try {
            if (db && getDoc && doc) {
                const userDoc = await getDoc(doc(db, "users", user.uid));
                if (userDoc.exists()) {
                    const data = userDoc.data();
                    userName = data.name || data.fullName || userName;
                    const storedPfp =
                        data.pfp || data.avatar || data.avatar_url || data.photoURL;
                    if (storedPfp) {
                        pfpUrl = cacheBustUrl(safeStorageUrl(storedPfp));
                    }
                }
            }
        } catch (error) {
            console.error("[JH] Error fetching user header data:", error);
        }

        const desktopName = document.getElementById("desktopUserName");
        const desktopPfp = document.getElementById("desktopPfp");
        const mobileName = document.getElementById("mobileUserName");
        const mobileEmail = document.getElementById("mobileEmail");
        const mobilePfp = document.getElementById("mobilePfp");

        if (desktopName) desktopName.textContent = userName.split(/\s+/)[0] || "Profile";
        if (desktopPfp) desktopPfp.src = pfpUrl;
        if (mobileName) mobileName.textContent = userName;
        if (mobileEmail) mobileEmail.textContent = user.email || "";
        if (mobilePfp) mobilePfp.src = pfpUrl;

        [desktopPfp, mobilePfp].forEach((img) => {
            if (!img) return;
            img.onerror = () => {
                img.onerror = null;
                img.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(
                    userName
                )}&background=08fb8f&color=000`;
            };
        });
    }

    function setDefaultProfile() {
        const desktopPfp = document.getElementById("desktopPfp");
        const mobilePfp = document.getElementById("mobilePfp");
        if (desktopPfp) desktopPfp.removeAttribute("src");
        if (mobilePfp) mobilePfp.removeAttribute("src");

        const mobileName = document.getElementById("mobileUserName");
        const mobileEmail = document.getElementById("mobileEmail");
        if (mobileName) mobileName.textContent = "Johar User";
        if (mobileEmail) mobileEmail.textContent = "";
    }

    // ============================================================
    // REAL FIRESTORE PRODUCTS
    // ============================================================

    function initProducts() {
        const grid = document.querySelector(".products-grid");
        // Profile page ka wishlist grid `.products-grid` use karta hai — use overwrite nahi karna hai
        if (!grid || grid.id === "realWishlistContainer") return;

        if (!db || !collection || !onSnapshot) {
            console.error("[JH] Firestore product system unavailable.");
            return;
        }

        unsubscribeProducts?.();

        unsubscribeProducts = onSnapshot(
            collection(db, "products"),
            (snapshot) => {
                currentProducts = snapshot.docs
                    .map((item) => ({
                        id: item.id,
                        ...item.data()
                    }))
                    .filter((product) => product.active !== false);

                renderProducts();
            },
            (error) => {
                console.error("[JH] Products listener error:", error);
                renderProductError();
            }
        );
    }

    function renderProducts() {
        const grid = document.querySelector(".products-grid");
        if (!grid || grid.id === "realWishlistContainer") return;

        if (!currentProducts.length) {
            grid.innerHTML = `
                <div class="jh-products-empty">
                    <strong>No products available yet.</strong>
                    <span>Products will appear here when they are published.</span>
                </div>
            `;
            return;
        }

        grid.innerHTML = currentProducts.map(renderProductCard).join("");
        bindProductActions();
        initProductSlider();
    }

    function renderProductError() {
        const grid = document.querySelector(".products-grid");
        if (!grid || grid.id === "realWishlistContainer") return;

        grid.innerHTML = `
            <div class="jh-products-empty">
                <strong>Products could not be loaded.</strong>
                <span>Please refresh and try again.</span>
            </div>
        `;
    }

    function renderProductCard(product) {
        const image = cacheBustUrl(getProductImage(product));
        const name = product.name || product.title || "Untitled Product";
        const price = Number(product.price ?? product.salePrice ?? 0);
        const oldPrice = product.compareAtPrice ?? product.originalPrice ?? null;
        const mrp = Number(oldPrice || 0);
        const hasDiscount = mrp > price && price > 0;

        const discountPercent = hasDiscount
            ? Math.round(((mrp - price) / mrp) * 100)
            : 0;
        const stock =
            product.stock === undefined || product.stock === null
                ? null
                : Number(product.stock);
        const outOfStock = stock !== null && stock <= 0;

        const imageHTML = image
            ? `<img src="${esc(image)}" alt="${esc(name)}" loading="lazy" decoding="async" draggable="false" data-product-image>`
            : `<div class="img-placeholder">JH</div>`;

        return `
            <div class="product-card glass-panel" data-product-id="${esc(product.id)}">
                <button
                    type="button"
                    class="fav-icon"
                    data-favorite="${esc(product.id)}"
                    aria-label="Add ${esc(name)} to wishlist"
                >
                    <i class="ri-heart-line"></i>
                </button>

                <a
    href="product-details.html?id=${encodeURIComponent(product.id)}"
    class="product-img"
    aria-label="View ${esc(name)}"
>
    ${hasDiscount ? `
        <span class="product-discount-badge">
            -${discountPercent}%
        </span>
    ` : ""}

    ${imageHTML}
</a>

                <div class="product-details">
                    <div>
                        <h3>${esc(name)}</h3>
                        <p class="price">
                            ${formatPrice(price)}
                            ${
                                oldPrice !== null && Number(oldPrice) > price
                                    ? `<del style="opacity:.45;font-size:.8em;margin-left:5px;">${formatPrice(oldPrice)}</del>`
                                    : ""
                            }
                        </p>
                        ${outOfStock ? `<small style="color:#ff5555;">Out of stock</small>` : ""}
                    </div>

                    <button
                        type="button"
                        class="cart-add-btn"
                        data-add-to-cart="${esc(product.id)}"
                        ${outOfStock ? "disabled" : ""}
                        aria-label="Add ${esc(name)} to cart"
                    >
                        <i class="ri-shopping-cart-2-line"></i>
                    </button>
                </div>
            </div>
        `;
    }

    function bindGlobalProductDelegation() {
        if (document.body.dataset.jhProductClicksBound === "true") return;
        document.body.dataset.jhProductClicksBound = "true";

        document.addEventListener("click", async (event) => {
            const addBtn = event.target.closest("[data-add-to-cart]");
            if (addBtn) {
                event.preventDefault();
                event.stopPropagation();
                if (addBtn.disabled) return;
                await addProductToCart(addBtn.dataset.addToCart);
                return;
            }

            const favBtn = event.target.closest("[data-favorite]");
            if (favBtn) {
                event.preventDefault();
                event.stopPropagation();
                await toggleWishlist(favBtn.dataset.favorite, favBtn);
            }
        });
    }

    function bindProductActions() {
        bindGlobalProductDelegation();

        document.querySelectorAll("[data-product-image]").forEach((image) => {
            image.onerror = () => {
                image.onerror = null;
                const placeholder = document.createElement("div");
                placeholder.className = "img-placeholder";
                placeholder.textContent = "JH";
                image.replaceWith(placeholder);
            };
        });

        restoreWishlistState();
    }

    // ============================================================
    // REAL FIRESTORE WISHLIST STATE
    // ============================================================

    async function toggleWishlist(productId, button) {
        const user = auth?.currentUser;
        if (!user) {
            window.showCustomPopup(
                "Login Required",
                "Please login to save your favorite products to your wishlist.",
                POPUP_IMAGES.loginRequired,
                "Login / Sign Up",
                "auth.html"
            );
            return;
        }

        const icon = button.querySelector("i");
        const wishlistDocId = `${user.uid}_${productId}`;
        const ref = doc(db, "wishlist", wishlistDocId);
        

        try {
            const snap = await getDoc(ref);
            if (snap.exists()) {
                await deleteDoc(ref);
                button.classList.remove("active");
                if (icon) icon.className = "ri-heart-line";
            } else {
                const productSnap = await getDoc(doc(db, "products", productId));
                if (productSnap.exists()) {
                    const product = productSnap.data();
                    await setDoc(ref, {
                        userId: user.uid,
                        productId: productId,
                        name: product.name || product.title || "Product",
                        price: Number(product.price ?? product.salePrice ?? 0),
                        image: getProductImage(product) || "",
                        addedAt: new Date()
                    });
                    button.classList.add("active");
                    if (icon) icon.className = "ri-heart-fill";
                }
            }
        } catch (error) {
            console.error("Wishlist error:", error);
            window.showCustomPopup(
                "Something Went Wrong",
                "Could not update your wishlist. Please try again.",
                POPUP_IMAGES.error,
                "Okay"
            );
        }
    }

    async function restoreWishlistState() {
        const user = auth?.currentUser;
        if (!user) return;

        try {
            const snap = await getDocs(
                query(collection(db, "wishlist"), where("userId", "==", user.uid))
            );
            const list = snap.docs.map((item) => item.data().productId);

            document.querySelectorAll("[data-favorite]").forEach((button) => {
                const id = button.dataset.favorite;
                const icon = button.querySelector("i");
                if (list.includes(id)) {
                    button.classList.add("active");
                    if (icon) icon.className = "ri-heart-fill";
                }
            });
        } catch (error) {
            console.error("Restore wishlist error:", error);
        }
    }

    // ============================================================
    // REAL FIRESTORE CART
    // ============================================================

    function cartRef(uid) {
        return collection(db, "carts", uid, "items");
    }

    function updateBadge(count) {
        document.querySelectorAll(".cart-badge").forEach((badge) => {
            badge.textContent = String(count);
            badge.hidden = count <= 0;
        });
    }

    function ensureCartStyles() {
        if (document.getElementById("jhCartStyles")) return;

        const style = document.createElement("style");
        style.id = "jhCartStyles";

        style.textContent = `
            #jhCartOverlay{
                position:fixed;
                inset:0;
                background:rgba(0,0,0,.68);
                backdrop-filter:blur(4px);
                z-index:9998;
                opacity:0;
                pointer-events:none;
                transition:.25s;
            }

            #jhCartDrawer{
                position:fixed;
                top:0;
                right:0;
                width:min(440px,94vw);
                height:100dvh;
                background:#050707;
                color:#fff;
                z-index:9999;
                transform:translateX(105%);
                transition:.3s;
                display:flex;
                flex-direction:column;
                border-left:1px solid rgba(8,251,143,.22);
                box-shadow:-20px 0 60px #000;
            }

            #jhCartDrawer.open{
                transform:translateX(0);
            }

            #jhCartOverlay.open{
                opacity:1;
                pointer-events:auto;
            }

            .jh-cart-head{
                display:flex;
                align-items:center;
                justify-content:space-between;
                padding:22px 20px;
                border-bottom:1px solid #1b2420;
            }

            .jh-cart-head button{
                background:none;
                border:0;
                color:#fff;
                font-size:28px;
                cursor:pointer;
                line-height:1;
            }

            .jh-cart-list{
                padding:12px 20px;
                overflow:auto;
                flex:1;
                display:flex;
                flex-direction:column;
            }

            .jh-cart-empty{
                flex:1;
                display:flex;
                flex-direction:column;
                align-items:center;
                justify-content:center;
                text-align:center;
                padding:36px 20px;
                gap:10px;
            }

            .jh-cart-empty-img{
                width:170px;
                max-width:65%;
                height:auto;
                object-fit:contain;
                margin-bottom:8px;
                filter:drop-shadow(0 12px 24px rgba(8,251,143,.18));
            }

            .jh-cart-empty h3{
                margin:0;
                color:#fff;
                font-size:1.2rem;
                font-weight:700;
            }

            .jh-cart-empty p{
                margin:0;
                color:#87918c;
                font-size:0.9rem;
                max-width:260px;
                line-height:1.5;
            }

            .jh-cart-empty-btn{
                margin-top:10px;
                display:inline-flex;
                align-items:center;
                gap:6px;
                padding:10px 20px;
                border-radius:999px;
                border:1px solid rgba(8,251,143,.4);
                background:rgba(8,251,143,.1);
                color:#08fb8f;
                font-size:0.86rem;
                font-weight:600;
                text-decoration:none;
                transition:.25s ease;
            }

            .jh-cart-empty-btn:hover{
                background:#08fb8f;
                color:#03150c;
            }

            .jh-cart-item{
                display:grid;
                grid-template-columns:68px minmax(0,1fr) auto;
                gap:12px;
                align-items:center;
                padding:14px 0;
                border-bottom:1px solid #17201c;
            }

            .jh-cart-item img{
                width:68px;
                height:78px;
                object-fit:cover;
                border-radius:10px;
                background:#101514;
            }

            .jh-cart-name{
                font-weight:700;
                white-space:nowrap;
                overflow:hidden;
                text-overflow:ellipsis;
            }

            .jh-cart-price{
                color:#08fb8f;
                margin-top:5px;
            }

            .jh-qty{
                display:flex;
                align-items:center;
                gap:8px;
                margin-top:8px;
            }

            .jh-qty button{
                width:27px;
                height:27px;
                border:1px solid #26342e;
                background:#0b100e;
                color:#fff;
                border-radius:6px;
                cursor:pointer;
            }

            .jh-remove{
                background:none;
                border:0;
                color:#ff5555;
                cursor:pointer;
                font-size:20px;
            }

            .jh-cart-foot{
                padding:20px;
                border-top:1px solid #1b2420;
            }

            .jh-total{
                display:flex;
                justify-content:space-between;
                font-size:18px;
                margin-bottom:15px;
            }

            .jh-checkout{
                width:100%;
                border:0;
                border-radius:12px;
                padding:14px;
                background:#08fb8f;
                color:#00150c;
                font-weight:800;
                cursor:pointer;
                transition:.2s ease;
            }

            .jh-checkout:hover{
                filter:brightness(1.06);
            }

            .jh-cart-note{
                font-size:.78rem;
                color:#87918c;
                margin-top:8px;
                text-align:center;
            }

            .jh-products-empty{
                width:100%;
                min-width:280px;
                padding:50px 25px;
                display:flex;
                flex-direction:column;
                gap:8px;
                text-align:center;
                color:#fff;
            }

            .jh-products-empty span{
                color:#87918c;
            }

            .cart-add-btn:disabled{
                opacity:.4;
                cursor:not-allowed;
            }

            [data-favorite].active{
                color:#08fb8f;
            }
        `;

        document.head.appendChild(style);
    }

    function ensureCartDrawer() {
        if (document.getElementById("jhCartDrawer")) return;

        ensureCartStyles();

        document.body.insertAdjacentHTML(
            "beforeend",
            `
                <div id="jhCartOverlay"></div>

                <aside id="jhCartDrawer" aria-label="Shopping cart" aria-hidden="true">
                    <div class="jh-cart-head">
                        <h2 style="margin:0">Your Cart</h2>
                        <button type="button" id="jhCartClose" aria-label="Close cart">×</button>
                    </div>

                    <div class="jh-cart-list" id="jhCartList"></div>

                    <div class="jh-cart-foot">
                        <div class="jh-total">
                            <span>Total</span>
                            <strong id="jhCartTotal">₹0</strong>
                        </div>

                        <button type="button" class="jh-checkout" id="jhCheckout">Checkout</button>

                        <div class="jh-cart-note">
                            Checkout/order system can be connected to Razorpay later.
                        </div>
                    </div>
                </aside>
            `
        );

        document.getElementById("jhCartClose")?.addEventListener("click", closeCart);
        document.getElementById("jhCartOverlay")?.addEventListener("click", closeCart);
        document.getElementById("jhCheckout")?.addEventListener("click", handleCheckout);
    }

    function openCart() {
        ensureCartDrawer();
        renderCart();

        const drawer = document.getElementById("jhCartDrawer");
        const overlay = document.getElementById("jhCartOverlay");

        drawer?.classList.add("open");
        drawer?.setAttribute("aria-hidden", "false");
        overlay?.classList.add("open");
        document.body.classList.add("jh-cart-open");
    }

    function closeCart() {
        const drawer = document.getElementById("jhCartDrawer");
        const overlay = document.getElementById("jhCartOverlay");

        drawer?.classList.remove("open");
        drawer?.setAttribute("aria-hidden", "true");
        overlay?.classList.remove("open");
        document.body.classList.remove("jh-cart-open");
    }

    
async function handleCheckout() {
    if (!currentItems.length) {
        closeCart();

        window.showCustomPopup(
            "Your Cart is Empty",
            "Looks like you haven't added any items yet. Explore our shop to get started.",
            POPUP_IMAGES.emptyCart,
            "Browse Products",
            "products.html"
        );

        return;
    }

    const checkoutItems = currentItems.map(item => ({
        productId: item.productId || item.id,
        name: item.name || "Product",
        price: Number(item.price || 0),
        quantity: Math.max(1, Number(item.quantity || 1)),
        image: item.image || "",
        color: item.color || null,
        size: item.size || null
    }));

    localStorage.setItem(
        "jh_checkout_items",
        JSON.stringify(checkoutItems)
    );

    closeCart();

    window.location.href = "checkout.html?mode=cart";
}



    function renderCart() {
        ensureCartDrawer();

        const list = document.getElementById("jhCartList");
        const totalEl = document.getElementById("jhCartTotal");
        if (!list || !totalEl) return;

        if (!currentItems.length) {
            list.innerHTML = `
                <div class="jh-cart-empty">
                    <img
                        src="${esc(POPUP_IMAGES.emptyCart)}"
                        alt="Empty Cart"
                        class="jh-cart-empty-img"
                        onerror="this.onerror=null;this.src='${FALLBACK_LOGO}';"
                    >
                    <h3>Your cart is empty</h3>
                    <p>Looks like you haven't added anything to your cart yet.</p>
                    <a href="products.html" class="jh-cart-empty-btn">
                        Explore Products <i class="ri-arrow-right-line"></i>
                    </a>
                </div>
            `;
            totalEl.textContent = "₹0";
            updateBadge(0);
            return;
        }

        let total = 0;
        let count = 0;

        list.innerHTML = currentItems
            .map((item) => {
                const price = Number(item.price || 0);
                const quantity = Math.max(1, Number(item.quantity || 1));

                total += price * quantity;
                count += quantity;

                const image = cacheBustUrl(safeStorageUrl(item.image));
                const imageSrc = image || FALLBACK_LOGO;

                return `
                    <div class="jh-cart-item">
                        <img
                            src="${esc(imageSrc)}"
                            alt="${esc(item.name || "Product")}"
                            onerror="this.onerror=null;this.src='${FALLBACK_LOGO}';"
                        >

                        <div>
                            <div class="jh-cart-name">${esc(item.name || "Product")}</div>
                            ${item.color || item.size ? `
    <div style="font-size: 0.78rem; color: var(--muted);">
        ${[
            item.color ? `Color: ${esc(item.color)}` : "",
            item.size ? `Size: ${esc(item.size)}` : ""
        ].filter(Boolean).join(" · ")}
    </div>
` : ""}
                            <div class="jh-cart-price">${formatPrice(price)}</div>

                            <div class="jh-qty">
                                <button type="button" data-minus="${esc(item.id)}" aria-label="Decrease quantity">−</button>
                                <span>${quantity}</span>
                                <button type="button" data-plus="${esc(item.id)}" aria-label="Increase quantity">+</button>
                            </div>
                        </div>

                        <button type="button" class="jh-remove" data-remove="${esc(item.id)}" aria-label="Remove item">×</button>
                    </div>
                `;
            })
            .join("");

        totalEl.textContent = formatPrice(total);
        updateBadge(count);

        list.querySelectorAll("[data-minus]").forEach((button) => {
            button.onclick = () => changeQty(button.dataset.minus, -1);
        });

        list.querySelectorAll("[data-plus]").forEach((button) => {
            button.onclick = () => changeQty(button.dataset.plus, 1);
        });

        list.querySelectorAll("[data-remove]").forEach((button) => {
            button.onclick = () => removeFromCart(button.dataset.remove);
        });
    }

    async function changeQty(productId, delta) {
        const user = auth?.currentUser;
        if (!user) return;

        try {
            const ref = doc(db, "carts", user.uid, "items", productId);
            const snap = await getDoc(ref);
            if (!snap.exists()) return;

            const quantity = Number(snap.data().quantity || 1) + delta;
            if (quantity <= 0) {
                await deleteDoc(ref);
            } else {
                await setDoc(ref, { quantity, updatedAt: new Date() }, { merge: true });
            }
        } catch (error) {
            console.error("[JH] Cart quantity error:", error);
        }
    }

    async function removeFromCart(productId) {
        const user = auth?.currentUser;
        if (!user) return;

        try {
            await deleteDoc(doc(db, "carts", user.uid, "items", productId));
        } catch (error) {
            console.error("[JH] Cart remove error:", error);
        }
    }

    async function addProductToCart(productId, options = {}) {
    const user = auth?.currentUser;

    if (!user) {
        window.showCustomPopup(
            "Login Required",
            "Please login or create an account to add products to your cart.",
            POPUP_IMAGES.loginRequired,
            "Login / Sign Up",
            "auth.html"
        );
        return;
    }

    try {
        const productSnap = await getDoc(
            doc(db, "products", productId)
        );

        if (!productSnap.exists()) {
            window.showCustomPopup(
                "Product Not Found",
                "This product could not be found in our store.",
                POPUP_IMAGES.error,
                "Okay"
            );
            return;
        }

        const product = productSnap.data();

        if (product.active === false) {
            window.showCustomPopup(
                "Currently Unavailable",
                "This product is unavailable right now.",
                POPUP_IMAGES.error,
                "Okay"
            );
            return;
        }

        const stock =
            product.stock === undefined ||
            product.stock === null ||
            product.stock === ""
                ? null
                : Number(product.stock);

        if (stock !== null && stock <= 0) {
            window.showCustomPopup(
                "Out of Stock",
                "This product is currently out of stock.",
                POPUP_IMAGES.error,
                "Okay"
            );
            return;
        }

        // Selected product variants
        const color = typeof options.color === "string"
            ? options.color.trim() || null
            : null;

        const size = typeof options.size === "string"
            ? options.size.trim() || null
            : null;

        const quantity = Number(options.quantity ?? 1);

        if (!Number.isSafeInteger(quantity) || quantity < 1) {
            throw new Error("Invalid cart quantity.");
        }

        // Separate cart entries for different colors and sizes
        const lineId = color || size
            ? "variant_" + encodeURIComponent(
                JSON.stringify([productId, color, size])
            )
            : productId;

        const ref = doc(
            db,
            "carts",
            user.uid,
            "items",
            lineId
        );

        const old = await getDoc(ref);

        const oldQty = old.exists()
            ? Number(old.data().quantity || 0)
            : 0;

        const newQty = oldQty + quantity;

        // Check total quantity across all variants
        const otherUnits = currentItems.reduce((total, item) => {
            if (
                item.id !== lineId &&
                (item.productId || item.id) === productId
            ) {
                return total + Number(item.quantity || 0);
            }

            return total;
        }, 0);

        if (stock !== null && newQty + otherUnits > stock) {
            window.showCustomPopup(
                "Stock Limit Reached",
                `Only ${stock} item(s) available right now.`,
                POPUP_IMAGES.error,
                "Okay"
            );
            return;
        }

        // Prefer selected variant image
        const image =
            safeStorageUrl(options.image) ||
            getProductImage(product) ||
            "";

        // Save to existing Firebase cart
        await setDoc(
            ref,
            {
                productId: productId,

                name: product.name || product.title || "",

                price: Number(
                    product.price ?? product.salePrice ?? 0
                ),

                image: image,

                color: color,
                size: size,

                quantity: newQty,

                updatedAt: new Date()
            },
            { merge: true }
        );

        openCart();

    } catch (error) {
        console.error("[JH] Add to cart error:", error);

        window.showCustomPopup(
            "Something Went Wrong",
            "Could not add this product to your cart. Please try again.",
            POPUP_IMAGES.error,
            "Okay"
        );
    }
}

    function bindCartButtons() {
        ensureCartDrawer();

        document.querySelectorAll(".cart-wrapper").forEach((button) => {
            if (button.dataset.jhCartReady === "true") return;

            button.dataset.jhCartReady = "true";
            button.setAttribute("role", "button");
            button.setAttribute("tabindex", "0");
            button.setAttribute("aria-label", "Shopping cart");

            button.addEventListener("click", (event) => {
                event.preventDefault();
                if (!auth?.currentUser) {
                    window.showCustomPopup(
                        "Login Required",
                        "You need to be logged in to view your shopping cart.",
                        POPUP_IMAGES.loginRequired,
                        "Login / Sign Up",
                        "auth.html"
                    );
                    return;
                }
                openCart();
            });

            button.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    button.click();
                }
            });
        });
    }

    function startCartListener(user) {
        if (unsubscribeCart) {
            unsubscribeCart();
            unsubscribeCart = null;
        }

        if (!user) {
            currentItems = [];
            renderCart();
            return;
        }

        if (!db || !collection || !onSnapshot) return;

        unsubscribeCart = onSnapshot(
            cartRef(user.uid),
            (snapshot) => {
                currentItems = snapshot.docs.map((item) => ({
                    id: item.id,
                    ...item.data()
                }));
                renderCart();
            },
            (error) => {
                console.error("[JH] Cart listener error:", error);
            }
        );
    }

    function initCart() {
        ensureCartDrawer();
        renderCart();
        bindCartButtons();
        bindGlobalProductDelegation();

        window.addProductToCart = addProductToCart;
        window.toggleWishlist = toggleWishlist;
        window.openJoharCart = openCart;
        window.closeJoharCart = closeCart;
    }
    
    // ============================================================
    // CUSTOM POPUP SYSTEM (Supports preset keys or direct image paths)
    // ============================================================

    window.closeCustomPopup = function () {
        const overlay = document.getElementById("customPopupOverlay");
        if (overlay) overlay.classList.remove("active");
    };

    window.showCustomPopup = function (
        title,
        message,
        imageSrcOrKey = "error",
        btnText = "Okay",
        redirectUrl = ""
    ) {
        let overlay = document.getElementById("customPopupOverlay");
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.id = "customPopupOverlay";
            overlay.className = "custom-popup-overlay";
            overlay.addEventListener("click", (event) => {
                if (event.target === overlay) window.closeCustomPopup();
            });
            document.body.appendChild(overlay);
        }

        const resolvedImg = POPUP_IMAGES[imageSrcOrKey] || imageSrcOrKey || POPUP_IMAGES.error;
        const hasLink = Boolean(redirectUrl && redirectUrl !== "#");

        const actionMarkup = hasLink
            ? `<a href="${esc(redirectUrl)}" class="custom-popup-btn">${esc(btnText)} <i class="ri-arrow-right-line"></i></a>`
            : `<button type="button" class="custom-popup-btn" id="customPopupOkBtn">${esc(btnText)}</button>`;

        overlay.innerHTML = `
            <div class="custom-popup-box" role="dialog" aria-modal="true">
                <i class="ri-close-line custom-popup-close" id="customPopupCloseIcon" role="button" aria-label="Close popup"></i>
                <img
                    src="${esc(resolvedImg)}"
                    alt="${esc(title)}"
                    class="custom-popup-img"
                    onerror="this.onerror=null;this.src='${FALLBACK_LOGO}';"
                >
                <h3 class="custom-popup-title">${esc(title)}</h3>
                <p class="custom-popup-msg">${esc(message)}</p>
                ${actionMarkup}
            </div>
        `;

        overlay.querySelector("#customPopupCloseIcon")?.addEventListener("click", window.closeCustomPopup);
        overlay.querySelector("#customPopupOkBtn")?.addEventListener("click", window.closeCustomPopup);

        setTimeout(() => {
            overlay.classList.add("active");
        }, 10);
    };

    // ============================================================
    // FLOATING JSS BUTTON
    // ============================================================

    function initFloatingJSS() {
        document.querySelectorAll(".floating-jss, .script-studio-bubble").forEach((link) => {
            link.addEventListener("click", () => {
                console.log("[JH] Opening Johar Script Studio.");
            });
        });
    }

    // ============================================================
    // ESCAPE KEY
    // ============================================================

    function initEscapeKey() {
        document.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;

            window.closeCustomPopup?.();
            closeCart();

            const menu = document.querySelector(".header-nav");
            const menuBtn = document.querySelector(".mobile-menu-btn");

            if (menu && menu.classList.contains("jh-mobile-open")) {
                menu.classList.remove("mobile-active");
                menu.classList.remove("jh-mobile-open");
                document.body.classList.remove("jh-menu-open");

                if (menuBtn) {
                    menuBtn.classList.remove("ri-close-line");
                    menuBtn.classList.add("ri-menu-line");
                    menuBtn.setAttribute("aria-expanded", "false");
                }
            }
        });
    }

    // ============================================================
    // PWA SERVICE WORKER
    // ============================================================

    function initPWA() {
        if (!("serviceWorker" in navigator)) return;

        window.addEventListener("load", async () => {
            try {
                const registration = await navigator.serviceWorker.register(
                    "./service-worker.js",
                    { scope: "./" }
                );
                console.log("[JH PWA] Service Worker registered:", registration.scope);
                await registration.update();
            } catch (error) {
                console.error("[JH PWA] Service Worker registration failed:", error);
            }
        });
    }

    // ============================================================
    // START
    // ============================================================

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
    } else {
        bootstrap();
    }

    initPWA();
})();

// =========================================
// CONTACT FORM — DIRECT EMAIL HANDLER
// =========================================
const contactForm = document.getElementById("contactForm");

if (contactForm) {
    const submitBtn = document.getElementById("contactSubmitBtn");
    const formStatus = document.getElementById("formStatus");
    const TARGET_EMAIL = "hello@joharhorizons.com";

    contactForm.addEventListener("submit", async (e) => {
        e.preventDefault();

        const name = document.getElementById("contactName").value.trim();
        const email = document.getElementById("contactEmail").value.trim();
        const topic = document.getElementById("contactTopic").value;
        const message = document.getElementById("contactMessage").value.trim();

        submitBtn.disabled = true;
        submitBtn.textContent = "Sending...";
        formStatus.textContent = "";
        formStatus.className = "form-status";

        try {
            const response = await fetch(`https://formsubmit.co/ajax/${TARGET_EMAIL}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify({
                    name,
                    email,
                    topic,
                    message,
                    _subject: `[Johar Horizons] ${topic} — from ${name}`,
                    _replyto: email,
                    _template: "table"
                })
            });

            if (response.ok) {
                formStatus.textContent = "Message sent successfully! Hum jald hi reply karenge.";
                formStatus.classList.add("success");
                contactForm.reset();
                window.showCustomPopup?.(
                    "Message Sent!",
                    "Thanks for reaching out to Johar Horizons. We will get back to you soon.",
                    "success",
                    "Done"
                );
            } else {
                throw new Error("Submission failed");
            }
        } catch {
            const subject = encodeURIComponent(`[Johar Horizons] ${topic} — ${name}`);
            const body = encodeURIComponent(
                `Name: ${name}\nEmail: ${email}\nTopic: ${topic}\n\nMessage:\n${message}`
            );
            window.location.href = `mailto:${TARGET_EMAIL}?subject=${subject}&body=${body}`;

            formStatus.textContent = "Opening your email app to send the message...";
            formStatus.classList.add("success");
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Send Message →";
        }
    });
}

// Checkout Address Picker Helper
function renderCheckoutAddressPicker(containerEl, userData, onSelect) {
    const addresses = Array.isArray(userData?.addresses) ? userData.addresses : [];
    if (!addresses.length) {
        containerEl.innerHTML = `
            <p style="color:var(--muted);font-size:0.88rem;">No saved addresses found.</p>
            <a href="profile.html#saved-addresses" class="btn btn-outline" style="margin-top:8px;">
                + Add Delivery Address
            </a>`;
        return;
    }

    const savedSelectedId = localStorage.getItem("jh_selected_checkout_address_id");
    let active =
        addresses.find((a) => a.id === savedSelectedId) ||
        addresses.find((a) => a.isDefault) ||
        addresses[0];

    const format = (a) =>
        [
            a.street,
            a.locality,
            a.city,
            a.state ? `${a.state}${a.pincode ? ` - ${a.pincode}` : ""}` : a.pincode,
            a.country
        ]
            .filter(Boolean)
            .join(", ");

    const paint = () => {
        containerEl.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:10px;">
                ${addresses
                    .map(
                        (a) => `
                    <label style="display:flex;gap:10px;align-items:flex-start;padding:12px;border-radius:12px;cursor:pointer;border:1px solid ${
                        a.id === active.id
                            ? "var(--green, #08fb8f)"
                            : "var(--glass-border, rgba(255,255,255,0.12))"
                    };background:${
                            a.id === active.id ? "rgba(8,251,143,0.06)" : "rgba(0,0,0,0.25)"
                        };">
                        <input type="radio" name="checkoutAddressId" value="${a.id}" ${
                            a.id === active.id ? "checked" : ""
                        } style="accent-color:var(--green,#08fb8f);margin-top:3px;">
                        <div style="font-size:0.85rem;line-height:1.45;">
                            <strong style="color:#fff;">${a.label}</strong>
                            ${
                                a.isDefault
                                    ? `<span style="margin-left:6px;font-size:0.7rem;color:#030505;background:var(--green,#08fb8f);padding:2px 7px;border-radius:999px;font-weight:700;">Default</span>`
                                    : ""
                            }
                            <div style="color:#e5ece9;margin-top:2px;">${a.fullName || ""} ${
                            a.phone ? `• ${a.phone}` : ""
                        }</div>
                            <div style="color:var(--muted);">${format(a)}</div>
                        </div>
                    </label>`
                    )
                    .join("")}
                <a href="profile.html#saved-addresses" style="color:var(--green);font-size:0.82rem;text-decoration:none;">
                    + Manage or add another address
                </a>
            </div>`;

        containerEl.querySelectorAll('input[name="checkoutAddressId"]').forEach((radio) => {
            radio.addEventListener("change", () => {
                active = addresses.find((a) => a.id === radio.value) || active;
                localStorage.setItem("jh_selected_checkout_address_id", active.id);
                paint();
                onSelect?.(active, format(active));
            });
        });
    };

    paint();
    onSelect?.(active, format(active));
}