const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
const loginModal = document.querySelector("#loginModal");

let properties = [];
let fallbackProperties = [];
let filters = {
  q: "",
  city: "",
  minPrice: "",
  maxPrice: "",
  gender: "",
  propertyType: "",
  sharing: "",
  ac: "",
  food: "",
  furnished: "",
  amenity: "",
  availability: "",
  sort: "recent",
  page: 1
};
let searchMeta = { total: 0, page: 1, perPage: 6, totalPages: 1, locations: [] };
let shortlist = new Set(JSON.parse(localStorage.getItem("roomly-shortlist") || "[]"));
let compareIds = new Set(JSON.parse(localStorage.getItem("roomly-compare") || "[]").map(Number));
let csrfToken = localStorage.getItem("roomly-csrf") || "";
let reactPropertyRoot = null;
let reactPropertyContainer = null;
let usingLocalFallback = false;
let unreadNotificationCount = 0;
let propertyLeafletMap = null;

function updateNotificationCount(count) {
  unreadNotificationCount = Number(count) || 0;
  const badge = document.querySelector("#notificationCount");
  if (!badge) return;
  badge.textContent = unreadNotificationCount;
  badge.hidden = unreadNotificationCount === 0;
}

async function syncNotifications() {
  if (!isLoggedIn()) {
    updateNotificationCount(0);
    return;
  }
  try {
    const result = await requestJSON("api/notifications.php");
    updateNotificationCount(result.unread_count);
  } catch (error) {
    updateNotificationCount(0);
  }
}

async function loadProperties() {
  if (properties.length) return properties;
  try {
    const result = await requestProperties();
    properties = result.items;
    searchMeta = result.meta;
  } catch (error) {
    const response = await fetch("data.json");
    if (!response.ok) throw error;
    const allProperties = await response.json();
    properties = allProperties;
    fallbackProperties = allProperties;
    usingLocalFallback = true;
    searchMeta = {
      total: allProperties.length,
      page: 1,
      perPage: 6,
      totalPages: Math.max(1, Math.ceil(allProperties.length / 6)),
      locations: [...new Set(allProperties.map(property => property.city))]
        .map(city => ({ city, property_count: allProperties.filter(property => property.city === city).length }))
    };
  }
  return properties;
}

async function requestProperties(pageOverride) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== "" && key !== "page") {
      const apiKey = {
        q: "q",
        city: "city",
        minPrice: "min_price",
        maxPrice: "max_price",
        gender: "gender",
        propertyType: "property_type",
        sharing: "sharing",
        ac: "ac",
        food: "food",
        furnished: "furnished",
        availability: "availability",
        sort: "sort"
      }[key];
      if (apiKey) params.set(apiKey, value);
    }
  });
  if (filters.amenity) params.set("amenities[]", filters.amenity);
  params.set("page", String(pageOverride || filters.page));
  params.set("per_page", "6");
  const response = await fetch(`api/properties.php?${params.toString()}`);
  if (!response.ok) throw new Error("Could not load matching properties.");
  const result = await response.json();
  if (!Array.isArray(result.items)) throw new Error("Property search returned an invalid response.");
  return {
    items: result.items.map(property => ({ ...property, id: Number(property.id) })),
    meta: {
      total: Number(result.total) || 0,
      page: Number(result.page) || 1,
      perPage: Number(result.per_page) || 6,
      totalPages: Number(result.total_pages) || 1,
      locations: Array.isArray(result.popular_locations) ? result.popular_locations : []
    }
  };
}

function formatPrice(price) {
  return new Intl.NumberFormat("en-IN").format(price);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2200);
}

async function requestJSON(url, options) {
  options = options || {};
  const headers = new Headers(options.headers || {});
  if (csrfToken && ["POST", "PUT", "PATCH", "DELETE"].includes((options.method || "GET").toUpperCase())) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  options.headers = headers;
  const response = await fetch(url, options);
  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("The server returned an unreadable response.");
  }
  if (!response.ok) {
    const requestError = new Error(result.error || "The request could not be completed.");
    Object.assign(requestError, result);
    throw requestError;
  }
  return result;
}

function updateShortlistCount() {
  document.querySelector("#shortlistCount").textContent = shortlist.size;
}

function saveShortlist() {
  localStorage.setItem("roomly-shortlist", JSON.stringify([...shortlist]));
  updateShortlistCount();
}

async function syncServerShortlist() {
  try {
    const authResponse = await fetch("api/auth.php");
    if (authResponse.ok) {
      const authResult = await authResponse.json();
      if (authResult.user) {
        localStorage.setItem("roomly-user", JSON.stringify(authResult.user));
        document.querySelector("#dashboardLink").hidden = false;
        if (authResult.user.name) document.querySelector("#loginButton").textContent = `Hi, ${authResult.user.name.split(" ")[0]}`;
      }
      if (authResult.csrf_token) {
        csrfToken = authResult.csrf_token;
        localStorage.setItem("roomly-csrf", csrfToken);
      }
    }
    const response = await fetch("api/interest.php");
    if (!response.ok) return;
    const result = await response.json();
    if (Array.isArray(result.properties)) {
      shortlist = new Set(result.properties.map(property => Number(property.id)));
      saveShortlist();
      renderCurrentRoute();
    }
  } catch (error) {
    showToast("Could not sync your saved homes. Check your connection.");
  }
}

function toggleShortlist(id) {
  const property = properties.find(item => Number(item.id) === Number(id));
  const wasSaved = shortlist.has(id);
  const propertyName = property?.name || "Property";
  if (shortlist.has(id)) {
    shortlist.delete(id);
    showToast(`${propertyName} removed from shortlist`);
  } else {
    shortlist.add(id);
    showToast(`${propertyName} saved on this device`);
  }
  saveShortlist();
  const user = JSON.parse(localStorage.getItem("roomly-user") || "null");
  if (user) {
    const requestUrl = wasSaved
      ? `api/interest.php?property_id=${encodeURIComponent(id)}`
      : "api/interest.php";
    fetch(requestUrl, {
      method: wasSaved ? "DELETE" : "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-CSRF-Token": csrfToken
      },
      body: wasSaved ? undefined : new URLSearchParams({ property_id: String(id) }).toString()
    })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Shortlist update failed");
      })
      .catch(error => showToast(error.message));
  } else {
    showToast("Saved on this device. Log in to sync your shortlist.");
  }
  renderCurrentRoute();
}

function renderReactProperties(items) {
  const rootElement = document.querySelector("#reactPropertyGrid");
  if (!rootElement) return;
  if (window.React && window.ReactDOM) {
    const e = React.createElement;
    const PropertyCard = ({ property }) => e("div", {
      dangerouslySetInnerHTML: { __html: cardTemplate(property) }
    });
    const tree = e("div", { className: "property-grid" },
      items.map(property => e(PropertyCard, { key: property.id, property }))
    );
    if (ReactDOM.createRoot) {
      if (reactPropertyContainer !== rootElement) {
        reactPropertyContainer = rootElement;
        reactPropertyRoot = ReactDOM.createRoot(rootElement);
      }
      reactPropertyRoot.render(tree);
    } else {
      ReactDOM.render(tree, rootElement);
    }
  } else {
    rootElement.className = "property-grid";
    rootElement.innerHTML = items.map(cardTemplate).join("");
  }
}

function cardTemplate(property) {
  const saved = shortlist.has(property.id);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
  return `
    <article class="property-card">
      <div class="card-image-wrap">
        <img class="card-image" src="${escape(property.image)}" alt="${escape(property.name)} accommodation">
        ${property.verification_status === "verified" ? '<span class="verified-badge">Verified</span>' : ""}
        <span class="gender-tag">${escape(property.gender)}</span>
        <button class="heart-button ${saved ? "saved" : ""}" type="button" data-shortlist="${Number(property.id)}" aria-label="${saved ? "Remove" : "Add"} ${escape(property.name)} ${saved ? "from" : "to"} shortlist"></button>
      </div>
      <div class="card-body">
        <p class="card-location">${escape(property.area)}, ${escape(property.city)}</p>
        <div class="card-title-row">
          <h3>${escape(property.name)}</h3>
          <div class="rating">${property.rating ? `<span>★</span> ${escape(property.rating)}` : "Not rated yet"}</div>
        </div>
        <div class="card-meta"><strong>₹${formatPrice(property.starting_room_rent || property.price)}</strong><span>/ month</span></div>
        <a class="card-link" href="#/property/${Number(property.id)}">View property</a>
      </div>
    </article>`;
}

function filteredProperties() {
  const source = usingLocalFallback ? fallbackProperties : properties;
  return source.filter(property => {
    const matchesCity = !filters.city || property.city.toLowerCase().includes(filters.city.toLowerCase()) ||
      (property.area || "").toLowerCase().includes(filters.city.toLowerCase());
    const matchesQuery = !filters.q || `${property.name} ${property.city} ${property.area || ""}`.toLowerCase().includes(filters.q.toLowerCase());
    const matchesGender = !filters.gender || property.gender === filters.gender;
    const matchesMin = !filters.minPrice || Number(property.price) >= Number(filters.minPrice);
    const matchesMax = !filters.maxPrice || Number(property.price) <= Number(filters.maxPrice);
    const matchesType = !filters.propertyType || property.property_type === filters.propertyType;
    const matchesSharing = !filters.sharing || (property.room_options || []).some(room => room.sharing_type === filters.sharing);
    const matchesAC = filters.ac === "" || (filters.ac === "1"
      ? property.amenities?.includes("AC")
      : property.has_ac === false);
    const matchesFood = filters.food === "" || (filters.food === "1"
      ? property.amenities?.includes("Meals")
      : property.food_available === 0);
    const matchesFurnished = !filters.furnished || property.furnished_status === filters.furnished;
    const matchesAvailability = !filters.availability || property.availability_status === filters.availability;
    const matchesAmenity = !filters.amenity || property.amenities?.includes(filters.amenity);
    return matchesCity && matchesQuery && matchesGender && matchesMin && matchesMax &&
      matchesType && matchesSharing && matchesAC && matchesFood && matchesFurnished &&
      matchesAvailability && matchesAmenity;
  });
}

async function renderHome() {
  app.innerHTML = '<div class="loading" role="status">Finding homes…</div>';
  try {
    await loadProperties();
  } catch (error) {
    app.innerHTML = `<section class="container error-state"><h1>We couldn’t load homes</h1><p>${error.message}</p><button class="primary-button" id="retryProperties" type="button">Try again</button></section>`;
    document.querySelector("#retryProperties").addEventListener("click", renderHome);
    return;
  }
  const allFallbackItems = usingLocalFallback ? filteredProperties() : properties;
  const visible = usingLocalFallback
    ? allFallbackItems.slice((filters.page - 1) * 6, filters.page * 6)
    : properties;
  if (usingLocalFallback) {
    searchMeta.total = allFallbackItems.length;
    searchMeta.totalPages = Math.max(1, Math.ceil(allFallbackItems.length / 6));
  }
  const featured = [...visible].filter(property => property.rating)
    .sort((left, right) => Number(right.rating) - Number(left.rating)).slice(0, 3);
  const recent = [...visible].filter(property => property.created_at)
    .sort((left, right) => new Date(right.created_at) - new Date(left.created_at)).slice(0, 3);
  const locations = searchMeta.locations || [];
  app.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Student-friendly homes</p>
        <h1>Find your space.<br><em>Feel at home.</em></h1>
        <p>Compare student homes, find the essentials that matter, and choose a place that fits your next chapter.</p>
        <div class="search-panel" role="search">
          <div class="search-field">
            <label for="locationSearch">City, locality, landmark or property</label>
            <input id="locationSearch" type="search" value="${escapeHTML(filters.q)}" list="cities" placeholder="Try Pune, Baner or a home name">
            <datalist id="cities">${locations.map(location => `<option value="${location.city}"></option>`).join("")}</datalist>
          </div>
          <div class="search-field">
            <label for="minRent">Min monthly rent</label>
            <input id="minRent" type="number" min="0" step="500" value="${filters.minPrice}" placeholder="₹0">
          </div>
          <div class="search-field">
            <label for="maxRent">Max monthly rent</label>
            <input id="maxRent" type="number" min="0" step="500" value="${filters.maxPrice}" placeholder="No limit">
          </div>
          <button class="search-button" id="applyFilters" type="button" aria-label="Search properties">⌕</button>
          <details class="advanced-filters">
            <summary>More filters</summary>
            <div class="advanced-filter-grid">
              <label>Accommodation<select id="typeFilter"><option value="">Any type</option>${option("pg", "PG")}${option("hostel", "Hostel")}${option("co_living", "Co-living")}</select></label>
              <label>Room sharing<select id="sharingFilter"><option value="">Any sharing</option>${option("single", "Single")}${option("double", "Double sharing")}${option("triple", "Triple sharing")}${option("dormitory", "Dormitory")}</select></label>
              <label>Gender accommodation<select id="genderFilter"><option value="">Everyone</option>${["Boys", "Girls", "Co-living"].map(value => option(value, value)).join("")}</select></label>
              <label>Air conditioning<select id="acFilter"><option value="">Any</option><option value="1">AC</option><option value="0">Non-AC</option></select></label>
              <label>Food<select id="foodFilter"><option value="">Any</option><option value="1">Food available</option><option value="0">No food</option></select></label>
              <label>Furnishing<select id="furnishedFilter"><option value="">Any</option>${option("furnished", "Furnished")}${option("unfurnished", "Unfurnished")}</select></label>
              <label>Availability<select id="availabilityFilter"><option value="">Any status</option>${option("available", "Available")}${option("full", "Full")}</select></label>
              <label>Amenity<select id="amenityFilter"><option value="">Any amenity</option>${["Wi-Fi", "Meals", "AC", "Laundry", "Power backup", "Housekeeping", "Gym", "Study lounge", "CCTV", "Common room"].map(value => option(value, value)).join("")}</select></label>
            </div>
          </details>
        </div>
      </div>
      <div class="hero-image" role="img" aria-label="Student accommodation"></div>
    </section>
    ${usingLocalFallback ? '<p class="container demo-notice" role="status">Showing demo listings because the live database is unavailable.</p>' : ""}
    <section class="section container">
      <div class="section-heading">
        <div><h2>Homes for every chapter</h2><p>Search real listings and compare the details that matter.</p></div>
        <span class="result-count">${searchMeta.total} ${searchMeta.total === 1 ? "property" : "properties"}</span>
      </div>
      <div class="filter-row" aria-label="Quick filters">
        <button class="chip ${!filters.gender ? "active" : ""}" type="button" data-gender="">All homes</button>
        <button class="chip ${filters.gender === "Boys" ? "active" : ""}" type="button" data-gender="Boys">For boys</button>
        <button class="chip ${filters.gender === "Girls" ? "active" : ""}" type="button" data-gender="Girls">For girls</button>
        <button class="chip ${filters.gender === "Co-living" ? "active" : ""}" type="button" data-gender="Co-living">Co-living</button>
        <label class="sort-control">Sort by
          <select id="sortFilter">${option("recent", "Recently added")}${option("price_asc", "Price: low to high")}${option("price_desc", "Price: high to low")}${option("rating", "Top rated")}</select>
        </label>
      </div>
      ${visible.length
        ? '<div id="reactPropertyGrid"></div>'
        : '<div class="empty-state"><h3>No matching homes yet</h3><p>Try widening your budget or removing some filters.</p><button class="secondary-button" id="clearFilters" type="button">Clear filters</button></div>'}
      ${visible.length ? paginationTemplate() : ""}
    </section>
    <section class="section soft-section">
      <div class="container">
        <div class="section-heading"><div><h2>Popular student locations</h2><p>Explore places with Roomly listings.</p></div></div>
        <div class="location-grid">${locations.map(location => `<button class="location-card" type="button" data-location="${escapeHTML(location.city)}"><strong>${escapeHTML(location.city)}</strong><span>${Number(location.property_count)} listed homes</span></button>`).join("")}</div>
      </div>
    </section>
    <section class="section container">
      <div class="section-heading"><div><h2>Top-rated homes</h2><p>Ratings are shown as provided with the current property listings.</p></div></div>
      ${featured.length ? `<div class="property-grid">${featured.map(cardTemplate).join("")}</div>` : '<div class="empty-state"><p>No listing ratings are available yet.</p></div>'}
    </section>
    <section class="section soft-section"><div class="container">
      <div class="section-heading"><div><h2>Recently added</h2><p>New listings will appear here when an owner publishes them.</p></div></div>
      ${recent.length ? `<div class="property-grid">${recent.map(cardTemplate).join("")}</div>` : '<div class="empty-state"><p>There are no dated new listings yet.</p></div>'}
    </div></section>
    <section class="section soft-section"><div class="container value-grid">
      <div><p class="eyebrow">Why Roomly</p><h2>Make a confident move.</h2><p>Compare rent, location and amenities in one place. Verification status is displayed only when a property has completed review.</p></div>
      <div class="value-card"><span>01</span><h3>Search your way</h3><p>Set a location, monthly budget and lifestyle filters.</p></div>
      <div class="value-card"><span>02</span><h3>Compare the details</h3><p>Review property features and shortlist the places you like.</p></div>
      <div class="value-card"><span>03</span><h3>Plan a visit</h3><p>Contact a property to arrange the next step before you decide.</p></div>
    </div></section>
    <section class="section container"><div class="section-heading"><div><h2>Student stories</h2><p>Only reviews from real stays will be shown here.</p></div></div><div class="empty-state"><p>Student testimonials will appear after the verified review workflow is available.</p></div></section>
    <section class="section container owner-cta"><div><p class="eyebrow">For property owners</p><h2>Welcome students to a place that feels like home.</h2><p>Owner tools and verification review are being added in the next Roomly release stage.</p></div><button class="secondary-button" id="ownerEnquiry" type="button">List a property</button></section>
    <footer class="site-footer"><div class="container"><a class="brand" href="#/">roomly</a><p>Find Your Space. Feel at Home.</p><span>Roomly — student accommodation discovery</span></div></footer>`;
  if (visible.length) renderReactProperties(visible);
  restoreFilterValues();

  document.querySelector("#applyFilters").addEventListener("click", () => applySearchFilters());
  document.querySelector("#locationSearch").addEventListener("input", debounce(() => applySearchFilters(), 300));
  document.querySelectorAll(".advanced-filter-grid select, #sortFilter").forEach(control => {
    control.addEventListener("change", () => applySearchFilters());
  });
  document.querySelectorAll("[data-gender]").forEach(button => {
    button.addEventListener("click", () => {
      filters.gender = button.dataset.gender;
      filters.page = 1;
      if (!usingLocalFallback) properties = [];
      renderHome();
    });
  });
  document.querySelectorAll("[data-location]").forEach(button => {
    button.addEventListener("click", () => {
      filters.q = button.dataset.location;
      filters.page = 1;
      if (!usingLocalFallback) properties = [];
      renderHome();
    });
  });
  document.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => applySearchFilters(Number(button.dataset.page)));
  });
  document.querySelector("#ownerEnquiry").addEventListener("click", () => showToast("Owner registration will be available in the next release stage."));
  document.querySelector("#clearFilters")?.addEventListener("click", () => {
    filters = { q: "", city: "", minPrice: "", maxPrice: "", gender: "", propertyType: "", sharing: "", ac: "", food: "", furnished: "", amenity: "", availability: "", sort: "recent", page: 1 };
    properties = usingLocalFallback ? properties : [];
    renderHome();
  });
}

function option(value, label) {
  return `<option value="${escapeHTML(value)}" ${filters.propertyType === value || filters.sharing === value || filters.gender === value || filters.furnished === value || filters.availability === value || filters.sort === value ? "selected" : ""}>${escapeHTML(label)}</option>`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
}

function formatPropertyType(value) {
  const labels = { pg: "PG", hostel: "Hostel", co_living: "Co-living" };
  return labels[value] || "Not specified";
}

function debounce(callback, delay) {
  let timeout;
  return (...args) => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => callback(...args), delay);
  };
}

function restoreFilterValues() {
  const values = {
    typeFilter: filters.propertyType,
    sharingFilter: filters.sharing,
    genderFilter: filters.gender,
    acFilter: filters.ac,
    foodFilter: filters.food,
    furnishedFilter: filters.furnished,
    availabilityFilter: filters.availability,
    amenityFilter: filters.amenity,
    sortFilter: filters.sort
  };
  Object.entries(values).forEach(([id, value]) => {
    const control = document.querySelector(`#${id}`);
    if (control) control.value = value;
  });
}

function paginationTemplate() {
  if (searchMeta.totalPages <= 1) return "";
  return `<nav class="pagination" aria-label="Property result pages">
    <button class="secondary-button" type="button" data-page="${Math.max(1, searchMeta.page - 1)}" ${searchMeta.page <= 1 ? "disabled" : ""}>Previous</button>
    <span>Page ${searchMeta.page} of ${searchMeta.totalPages}</span>
    <button class="secondary-button" type="button" data-page="${Math.min(searchMeta.totalPages, searchMeta.page + 1)}" ${searchMeta.page >= searchMeta.totalPages ? "disabled" : ""}>Next</button>
  </nav>`;
}

async function applySearchFilters(page) {
  filters.q = document.querySelector("#locationSearch")?.value.trim() || "";
  filters.minPrice = document.querySelector("#minRent")?.value || "";
  filters.maxPrice = document.querySelector("#maxRent")?.value || "";
  filters.propertyType = document.querySelector("#typeFilter")?.value || "";
  filters.sharing = document.querySelector("#sharingFilter")?.value || "";
  filters.gender = document.querySelector("#genderFilter")?.value || filters.gender;
  filters.ac = document.querySelector("#acFilter")?.value || "";
  filters.food = document.querySelector("#foodFilter")?.value || "";
  filters.furnished = document.querySelector("#furnishedFilter")?.value || "";
  filters.availability = document.querySelector("#availabilityFilter")?.value || "";
  filters.amenity = document.querySelector("#amenityFilter")?.value || "";
  filters.sort = document.querySelector("#sortFilter")?.value || "recent";
  filters.page = page || 1;
  app.innerHTML = '<div class="loading" role="status">Applying filters…</div>';
  try {
    if (usingLocalFallback) {
      const all = filteredProperties();
      const order = { price_asc: (a, b) => a.price - b.price, price_desc: (a, b) => b.price - a.price, rating: (a, b) => b.rating - a.rating, recent: (a, b) => b.id - a.id };
      all.sort(order[filters.sort] || order.recent);
      searchMeta = { ...searchMeta, total: all.length, totalPages: Math.max(1, Math.ceil(all.length / 6)), page: filters.page };
      properties = all.slice((filters.page - 1) * 6, filters.page * 6);
      renderHome();
      return;
    }
    const result = await requestProperties(filters.page);
    properties = result.items;
    searchMeta = result.meta;
  } catch (error) {
    app.innerHTML = `<section class="container error-state"><h2>Search couldn’t be completed</h2><p>${escapeHTML(error.message)}</p><button class="secondary-button" id="retrySearch" type="button">Try again</button></section>`;
    document.querySelector("#retrySearch").addEventListener("click", () => applySearchFilters(filters.page));
    return;
  }
  renderHome();
}

async function renderDetail(id) {
  app.innerHTML = '<div class="loading">Loading property…</div>';
  await loadProperties();
  let property = properties.find(item => item.id === Number(id));
  try {
    const response = await fetch(`api/property.php?id=${encodeURIComponent(id)}`);
    if (response.ok) property = await response.json();
  } catch (error) {}
  if (!property) {
    app.innerHTML = '<section class="container shortlist-empty"><div><h1>Property not found</h1><a class="card-link" href="#/">Back to explore</a></div></section>';
    return;
  }
  property.id = Number(property.id);
  let reviewData = { reviews: [], summary: { review_count: 0, average_rating: null } };
  let reviewError = "";
  try {
    reviewData = await requestJSON(`api/reviews.php?property_id=${encodeURIComponent(id)}`);
  } catch (error) {
    reviewError = error.message;
  }
  const saved = shortlist.has(property.id);
  const availableRooms = (property.room_options || []).filter(room => Number(room.available_beds) > 0);
  const canRequestBooking = property.availability_status === "available" && availableRooms.length > 0;
  const minimumDate = new Date();
  const localToday = `${minimumDate.getFullYear()}-${String(minimumDate.getMonth() + 1).padStart(2, "0")}-${String(minimumDate.getDate()).padStart(2, "0")}`;
  const localDateTime = `${localToday}T${String(minimumDate.getHours()).padStart(2, "0")}:${String(minimumDate.getMinutes()).padStart(2, "0")}`;
  app.innerHTML = `
    <section class="detail container">
      <a class="back-link" href="#/">← Back to homes</a>
      <div class="detail-grid">
        <div>
          <div class="detail-gallery">
            ${(property.gallery || [property.image]).map((image, index) => `<img src="${escapeHTML(image)}" alt="${escapeHTML(property.name)} view ${index + 1}">`).join("")}
          </div>
          <section class="nearby-section" aria-labelledby="nearbyHeading">
            <div class="section-heading"><div><h2 id="nearbyHeading">Location & nearby essentials</h2><p>Places shown are sourced from OpenStreetMap.</p></div></div>
            <div id="propertyMap" class="property-map" aria-label="Map showing the property and nearby places"></div>
            <p class="form-note" id="nearbyStatus" role="status">Loading location and nearby places…</p>
            <ul class="nearby-list" id="nearbyPlaces"></ul>
            <p class="map-attribution">Map data © OpenStreetMap contributors</p>
          </section>
          <div class="detail-main">
            <p class="eyebrow">${escapeHTML(property.gender)} accommodation</p>
            <h1>${escapeHTML(property.name)} ${property.verification_status === "verified" ? '<span class="verified-badge detail-verified">Verified</span>' : ""}</h1>
            <div class="detail-location">${escapeHTML(property.full_address || [property.area, property.city].filter(Boolean).join(", "))}${property.landmark ? ` · Near ${escapeHTML(property.landmark)}` : ""} · <span class="rating">${property.rating ? `<span>★</span> ${escapeHTML(property.rating)}` : "Not rated yet"}</span></div>
            <p class="availability-note">${property.availability_status === "available" ? "Availability confirmed" : property.availability_status === "full" ? "Currently full" : "Availability not yet confirmed"}</p>
            <div class="detail-facts">
              <span>Type: ${formatPropertyType(property.property_type)}</span>
              <span>Deposit: ${property.security_deposit === null || property.security_deposit === undefined ? "Not provided" : `₹${formatPrice(property.security_deposit)}`}</span>
              <span>Food: ${property.food_available === null || property.food_available === undefined ? "Not specified" : property.food_available ? "Available" : "Not available"}</span>
              <span>AC: ${property.ac_available === null || property.ac_available === undefined ? "Not specified" : property.ac_available ? "Available" : "Not available"}</span>
            </div>
            ${(property.room_options || []).length ? `<h2>Room options</h2><div class="amenities">${property.room_options.map(room => `<span class="amenity">${escapeHTML(room.sharing_type)} · ${room.monthly_rent ? `₹${formatPrice(room.monthly_rent)}/month` : "Price not provided"} · ${Number(room.available_beds)} beds currently available</span>`).join("")}</div>` : ""}
            <div class="amenities">${(property.amenities || []).map(amenity => `<span class="amenity">✓ ${escapeHTML(amenity)}</span>`).join("")}</div>
            <h2>About this home</h2>
            <p class="detail-description">${escapeHTML(property.description)}</p>
          </div>
        </div>
        <aside class="booking-card">
          <div class="booking-price">₹${formatPrice(property.price)} <span>/ month</span></div>
          <p>Security deposit: ${property.security_deposit === null || property.security_deposit === undefined ? "Not provided" : `₹${formatPrice(property.security_deposit)}`}</p>
          <a class="card-link estimator-link" href="#/calculator?rent=${encodeURIComponent(property.price)}&deposit=${encodeURIComponent(property.security_deposit || 0)}">Estimate monthly and move-in costs</a>
          <hr>
          <h2>Request a booking</h2>
          ${canRequestBooking ? `
            <form class="workflow-form" id="bookingRequestForm">
              <label>Room option
                <select name="room_option_id" required>${availableRooms.map(room => `<option value="${Number(room.id)}">${escapeHTML(room.sharing_type)} · ${room.monthly_rent ? `₹${formatPrice(room.monthly_rent)}/month` : "price not provided"} · ${Number(room.available_beds)} bed${Number(room.available_beds) === 1 ? "" : "s"}</option>`).join("")}</select>
              </label>
              <label>Expected move-in date<input name="move_in_date" type="date" min="${localToday}" required></label>
              <button class="primary-button full" type="submit">Send booking request</button>
              <p class="form-note">A request holds one published bed until it is cancelled or reviewed by the owner.</p>
            </form>` : `<p class="form-note">Booking requests open when the owner confirms availability and publishes room options with available bed counts.</p>`}
          <hr>
          <h2>Request a property visit</h2>
          <form class="workflow-form" id="visitRequestForm">
            <label>Preferred date and time<input name="requested_at" type="datetime-local" min="${localDateTime}" required></label>
            <label>Message (optional)<textarea name="message" rows="3" maxlength="1000" placeholder="Share a note for the property owner"></textarea></label>
            <button class="primary-button full" type="submit">Request a visit</button>
          </form>
          <button class="secondary-button ${saved ? "saved" : ""}" id="detailShortlist" type="button">${saved ? "♥ Saved to shortlist" : "♡ Add to shortlist"}</button>
        </aside>
        <section class="review-section">
          <div class="section-heading"><div><h2>Student reviews</h2><p>Only reviews approved for publication are displayed.</p></div>
            ${Number(reviewData.summary?.review_count) ? `<span class="result-count">${Number(reviewData.summary.review_count)} approved · ★ ${Number(reviewData.summary.average_rating).toFixed(1)} / 5</span>` : ""}
          </div>
          ${reviewError ? `<p class="form-error" role="status">${escapeHTML(reviewError)}</p>` : ""}
          ${property.my_review ? `<p class="form-note">Your review is ${escapeHTML(property.my_review.status)} moderation.</p>` : `
            <form class="workflow-form review-form" id="reviewForm">
              <label>Your rating<select name="rating" required><option value="">Choose a rating</option><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3">3 — Okay</option><option value="2">2 — Poor</option><option value="1">1 — Very poor</option></select></label>
              <label>Your review<textarea name="body" rows="4" minlength="20" maxlength="2000" required placeholder="Share what you know about this accommodation (20–2,000 characters)"></textarea></label>
              <button class="secondary-button" type="submit">Submit review for moderation</button>
              <p class="form-note">Your review stays private until an administrator approves it. One review per account and property.</p>
            </form>`}
          ${reviewData.reviews.length ? `<div class="review-list">${reviewData.reviews.map(review => `<article class="review-card"><div class="review-heading"><strong>${escapeHTML(review.reviewer_name)}</strong><span>★ ${Number(review.rating)} / 5</span></div><p>${escapeHTML(review.body)}</p><time>${escapeHTML(new Date(review.created_at).toLocaleDateString())}</time></article>`).join("")}</div>` : '<div class="empty-state"><p>No approved student reviews yet.</p></div>'}
        </section>
      </div>
    </section>`;
  document.querySelector("#detailShortlist").addEventListener("click", () => toggleShortlist(property.id));
  loadNearbyPlaces(property);
  document.querySelector("#visitRequestForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!isLoggedIn()) return promptLogin();
    const form = event.currentTarget;
    const values = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await requestJSON("api/visits.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property_id: property.id,
          requested_at: values.get("requested_at"),
          message: values.get("message")
        })
      });
      form.reset();
      showToast("Visit request sent. Track its status under My requests.");
      syncNotifications();
    } catch (error) {
      showToast(error.message);
    } finally {
      button.disabled = false;
    }
  });
  document.querySelector("#bookingRequestForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!isLoggedIn()) return promptLogin();
    const form = event.currentTarget;
    const values = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await requestJSON("api/bookings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property_id: property.id,
          room_option_id: values.get("room_option_id"),
          move_in_date: values.get("move_in_date")
        })
      });
      showToast("Booking request sent. Track its status under My requests.");
      syncNotifications();
      await renderDetail(property.id);
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  });
  document.querySelector("#reviewForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!isLoggedIn()) return promptLogin();
    const form = event.currentTarget;
    const values = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await requestJSON("api/reviews.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property_id: property.id,
          rating: values.get("rating"),
          body: values.get("body")
        })
      });
      showToast("Review submitted for administrator moderation.");
      await renderDetail(property.id);
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  });
}

function isLoggedIn() {
  return Boolean(JSON.parse(localStorage.getItem("roomly-user") || "null"));
}

function promptLogin() {
  loginModal.hidden = false;
  document.querySelector("#authEmail").focus();
}

async function renderActivity() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Log in to see your requests</h1><p>Booking requests and property visits are tied to your account.</p><button class="primary-button" id="activityLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#activityLogin").addEventListener("click", promptLogin);
    return;
  }
  app.innerHTML = '<div class="loading" role="status">Loading your requests…</div>';
  const [bookingResult, visitResult] = await Promise.all([
    requestJSON("api/bookings.php"),
    requestJSON("api/visits.php")
  ]);
  const bookings = bookingResult.bookings || [];
  const visits = visitResult.visits || [];
  const statusLabel = value => String(value).charAt(0).toUpperCase() + String(value).slice(1);
  const canCancel = status => ["pending", "confirmed", "scheduled"].includes(status);
  app.innerHTML = `
    <section class="section container activity-page">
      <a class="back-link" href="#/">← Explore homes</a>
      <div class="section-heading"><div><h1>My requests</h1><p>Track booking requests and property visits associated with your account.</p></div></div>
      <h2>Booking requests</h2>
      ${bookings.length ? `<div class="activity-list">${bookings.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3><p>${escapeHTML([item.area, item.city].filter(Boolean).join(", "))} · ${escapeHTML(item.sharing_type)} · ₹${formatPrice(item.monthly_rent)}/month</p><p>Move-in: ${escapeHTML(new Date(`${item.move_in_date}T00:00:00`).toLocaleDateString())} · <strong>${escapeHTML(statusLabel(item.status))}</strong></p></div>${canCancel(item.status) ? `<button class="secondary-button" type="button" data-cancel-booking="${Number(item.id)}">Cancel request</button>` : ""}</article>`).join("")}</div>` : '<div class="empty-state"><p>You have no booking requests.</p></div>'}
      <h2 class="activity-subheading">Property visits</h2>
      ${visits.length ? `<div class="activity-list">${visits.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3><p>${escapeHTML([item.area, item.city].filter(Boolean).join(", "))}</p><p>Preferred time: ${escapeHTML(new Date(String(item.requested_at).replace(" ", "T")).toLocaleString())} · <strong>${escapeHTML(statusLabel(item.status))}</strong></p>${item.message ? `<p>${escapeHTML(item.message)}</p>` : ""}</div>${canCancel(item.status) ? `<button class="secondary-button" type="button" data-cancel-visit="${Number(item.id)}">Cancel visit</button>` : ""}</article>`).join("")}</div>` : '<div class="empty-state"><p>You have no visit requests.</p></div>'}
    </section>`;
  document.querySelectorAll("[data-cancel-booking]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await requestJSON(`api/bookings.php?id=${encodeURIComponent(button.dataset.cancelBooking)}`, { method: "DELETE" });
        showToast("Booking request cancelled.");
        syncNotifications();
        await renderActivity();
      } catch (error) {
        showToast(error.message);
        button.disabled = false;
      }
    });
  });
  document.querySelectorAll("[data-cancel-visit]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await requestJSON(`api/visits.php?id=${encodeURIComponent(button.dataset.cancelVisit)}`, { method: "DELETE" });
        showToast("Visit request cancelled.");
        syncNotifications();
        await renderActivity();
      } catch (error) {
        showToast(error.message);
        button.disabled = false;
      }
    });
  });
}

function statusPill(status) {
  return `<span class="status-pill status-${escapeHTML(status || "unknown")}">${escapeHTML(status || "unknown")}</span>`;
}

async function dashboardAction(payload) {
  return requestJSON("api/dashboard.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

async function renderDashboard() {
  const user = JSON.parse(localStorage.getItem("roomly-user") || "null");
  if (!user) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Your Roomly dashboard</h1><p>Log in to manage your requests, property listings, and account.</p><button class="primary-button" id="dashboardLogin">Log in</button></div></section>`;
    document.querySelector("#dashboardLogin").addEventListener("click", promptLogin);
    return;
  }
  app.innerHTML = '<div class="loading">Loading your dashboard…</div>';
  const requestedRole = new URLSearchParams((window.location.hash.split("?")[1] || "")).get("role");
  const url = requestedRole ? `api/dashboard.php?role=${encodeURIComponent(requestedRole)}` : "api/dashboard.php";
  const data = await requestJSON(url);
  const activeRole = data.role;
  const roleSwitcher = (user.roles || []).length > 1
    ? `<label class="dashboard-role">Dashboard <select id="dashboardRole">${user.roles.map(role => `<option value="${escapeHTML(role)}" ${role === activeRole ? "selected" : ""}>${escapeHTML(role)}</option>`).join("")}</select></label>` : "";
  const title = activeRole === "student" ? "Student dashboard" : activeRole === "owner" ? "Owner dashboard" : "Admin dashboard";
  const header = `<section class="section container dashboard-page"><a class="back-link" href="#/">← Explore homes</a><div class="section-heading"><div><p class="eyebrow">${escapeHTML(user.name || "Roomly account")}</p><h1>${title}</h1><p>Manage account activity and Roomly workflows. Data below comes from your account.</p></div>${roleSwitcher}</div>`;
  if (activeRole === "student") {
    app.innerHTML = `${header}
      <div class="dashboard-stats"><article><strong>${data.bookings.length}</strong><span>Booking requests</span></article><article><strong>${data.visits.length}</strong><span>Property visits</span></article><article><strong>${data.reviews.length}</strong><span>Reviews submitted</span></article></div>
      <h2>Booking requests</h2>${data.bookings.length ? `<div class="activity-list">${data.bookings.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3><p>${escapeHTML(item.sharing_type)} · ₹${formatPrice(item.monthly_rent)}/month · Move-in ${escapeHTML(item.move_in_date)}</p>${statusPill(item.status)}</div></article>`).join("")}</div>` : '<div class="empty-state"><p>No booking requests yet.</p></div>'}
      <h2 class="activity-subheading">Property visits</h2>${data.visits.length ? `<div class="activity-list">${data.visits.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3><p>${escapeHTML(new Date(String(item.requested_at).replace(" ", "T")).toLocaleString())}</p>${statusPill(item.status)}</div></article>`).join("")}</div>` : '<div class="empty-state"><p>No visit requests yet.</p></div>'}
      <h2 class="activity-subheading">Review moderation</h2>${data.reviews.length ? `<div class="activity-list">${data.reviews.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3><p>${Number(item.rating)} / 5 · submitted ${escapeHTML(new Date(item.created_at).toLocaleDateString())}</p>${statusPill(item.status)}</div></article>`).join("")}</div>` : '<div class="empty-state"><p>No reviews submitted yet.</p></div>'}
      <div class="dashboard-panel"><h2>Report an issue</h2><form class="dashboard-form" id="reportForm"><label>Concern about<select name="target_type" required><option value="property">Property</option><option value="user">User</option><option value="review">Review</option><option value="booking">Booking</option></select></label><label>Record ID<input type="number" min="1" name="target_id" required></label><label>Reason<textarea name="reason" minlength="5" maxlength="1000" required></textarea></label><button class="secondary-button">Submit report</button></form></div></section>`;
    bindReportForm();
  } else if (activeRole === "owner") {
    app.innerHTML = `${header}
      <div class="dashboard-stats"><article><strong>${data.properties.length}</strong><span>Your properties</span></article><article><strong>${data.bookings.filter(item => item.status === "pending").length}</strong><span>Booking requests</span></article><article><strong>${data.visits.filter(item => item.status === "pending").length}</strong><span>Visit requests</span></article><article><strong>${data.verifications.filter(item => item.status === "pending").length}</strong><span>Pending verification</span></article></div>
      <div class="dashboard-panel"><h2>Add or edit a property</h2><form class="dashboard-form property-edit-form" id="ownerPropertyForm">
        <input type="hidden" name="id"><label>Property name<input name="name" maxlength="150" required></label><label>City<input name="city" maxlength="100" required></label><label>Area<input name="area" maxlength="100"></label>
        <label>Accommodation<select name="gender"><option>Boys</option><option>Girls</option><option>Co-living</option></select></label><label>Property type<select name="property_type"><option value="pg">PG</option><option value="hostel">Hostel</option><option value="co_living">Co-living</option><option value="other">Other</option></select></label>
        <label>Base rent (₹/month)<input name="price" type="number" min="0" step="0.01" required></label><label>Deposit (₹)<input name="security_deposit" type="number" min="0" step="0.01"></label>
        <label>Availability<select name="availability_status"><option value="unknown">Not specified</option><option value="available">Available</option><option value="full">Full</option></select></label>
        <label>Cover image URL<input name="image" type="url" required placeholder="https://..."></label><label class="wide-field">Description<textarea name="description" maxlength="5000"></textarea></label><button class="primary-button">Save property</button><button type="button" class="secondary-button" id="resetPropertyForm">Clear form</button>
      </form><p class="form-note">New properties are held for administrator review. Existing public listings remain unchanged until edited.</p></div>
      <h2>Your properties</h2>${data.properties.length ? `<div class="dashboard-cards">${data.properties.map(item => `<article class="dashboard-card"><div class="dashboard-card-heading"><div><h3>${escapeHTML(item.name)}</h3><p>${escapeHTML([item.area,item.city].filter(Boolean).join(", "))} · ₹${formatPrice(item.price)}/month</p></div>${statusPill(item.moderation_status)}</div><p>Verification: ${statusPill(item.verification_status)} · Availability: ${escapeHTML(item.availability_status || "unknown")}</p><button class="secondary-button" data-edit-property="${Number(item.id)}">Edit listing</button>
        <div class="owner-images">${data.images.filter(image => Number(image.property_id) === Number(item.id)).map(image => `<div><a href="${escapeHTML(image.image_url)}" target="_blank" rel="noopener noreferrer">Property image</a>${image.image_url !== item.image ? `<button type="button" class="secondary-button" data-remove-image="${Number(image.id)}">Remove</button>` : ""}</div>`).join("")}</div>
        <form class="inline-dashboard-form" data-image-form="${Number(item.id)}"><label>Add property image URL<input name="image_url" type="url" required></label><button class="secondary-button">Add image</button></form>
        <form class="inline-dashboard-form room-form" data-room-form="${Number(item.id)}"><input type="hidden" name="id"><label>Sharing<select name="sharing_type"><option>single</option><option>double</option><option>triple</option><option>dormitory</option></select></label><label>Rent<input name="monthly_rent" type="number" min="0" step="0.01"></label><label>Available rooms/beds<input name="available_beds" type="number" min="0" max="5000" value="0" required></label><label>AC<select name="has_ac"><option value="">Unknown</option><option value="1">Yes</option><option value="0">No</option></select></label><button class="secondary-button">Save room option</button></form>
        ${(data.rooms.filter(room => Number(room.property_id) === Number(item.id))).map(room => `<button type="button" class="room-summary" data-edit-room="${Number(room.id)}">Edit ${escapeHTML(room.sharing_type)} · ${room.monthly_rent ? `₹${formatPrice(room.monthly_rent)}` : "rent not set"} · ${Number(room.available_beds)} beds</button>`).join("")}
        <details class="document-details"><summary>Submit verification documents</summary><form class="inline-dashboard-form verify-form" data-verify-form="${Number(item.id)}"><label>Document type<input name="document_type" required placeholder="Ownership / identity"></label><label>Document reference or URL<input name="document_reference" required placeholder="Secure reference or https://..."></label><label>Note<textarea name="owner_note" maxlength="1000"></textarea></label><button class="secondary-button">Submit for review</button></form></details>
        <p class="form-note">Room options: ${(data.rooms.filter(room => Number(room.property_id) === Number(item.id))).map(room => `${escapeHTML(room.sharing_type)} · ₹${room.monthly_rent ? formatPrice(room.monthly_rent) : "not set"} · ${Number(room.available_beds)} beds`).join("; ") || "none entered"}</p></article>`).join("")}</div>` : '<div class="empty-state"><p>You have not added a property.</p></div>'}
      <h2 class="activity-subheading">Booking and enquiry management</h2>${renderOwnerRequests(data)}
      <h2 class="activity-subheading">Verification submissions</h2>${data.verifications.length ? `<div class="activity-list">${data.verifications.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)}</h3>${statusPill(item.status)}<p>${escapeHTML(item.review_note || item.owner_note || "Awaiting review")}</p></div></article>`).join("")}</div>` : '<div class="empty-state"><p>No verification submissions.</p></div>'}</section>`;
    bindOwnerDashboard(data);
  } else {
    app.innerHTML = `${header}<div class="dashboard-stats">${Object.entries(data.stats).map(([key,value]) => `<article><strong>${Number(value)}</strong><span>${escapeHTML(key.replaceAll("_"," "))}</span></article>`).join("")}</div>
      ${adminSection("Users", data.users.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.name)}</strong><p>${escapeHTML(item.email)} · ${escapeHTML(item.roles || "no role")}</p>${statusPill(item.status)}</div><div class="moderation-actions"><button class="secondary-button" data-admin-action="set_user_status" data-id="${Number(item.id)}" data-status="${item.status === "suspended" ? "active" : "suspended"}">${item.status === "suspended" ? "Reinstate" : "Suspend"}</button><select data-role-user="${Number(item.id)}"><option value="student">Student</option><option value="owner">Owner</option><option value="admin">Admin</option></select><button class="secondary-button" data-assign-role="${Number(item.id)}">Assign role</button></div></article>`))}
      ${adminSection("Property moderation", data.properties.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.name)}</strong><p>${escapeHTML(item.owner_name || "Legacy listing")} · ${escapeHTML([item.area,item.city].filter(Boolean).join(", "))}</p>${statusPill(item.moderation_status)}</div><div class="moderation-actions">${["approved","rejected","suspended"].map(status => `<button class="secondary-button" data-admin-action="moderate_property" data-id="${Number(item.id)}" data-status="${status}">${status}</button>`).join("")}</div></article>`))}
      ${adminSection("Verification review", data.verifications.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.property_name)}</strong><p>Owner ${escapeHTML(item.owner_name)} · ${escapeHTML(item.owner_note || "No owner note")}</p>${statusPill(item.status)}<ul>${data.documents.filter(doc => Number(doc.submission_id) === Number(item.id)).map(doc => `<li>${escapeHTML(doc.document_type)}: ${escapeHTML(doc.document_reference)}</li>`).join("")}</ul></div><div class="moderation-actions">${item.status === "pending" ? `<button class="secondary-button" data-admin-action="review_verification" data-id="${Number(item.id)}" data-status="approved">Approve</button><button class="secondary-button" data-admin-action="review_verification" data-id="${Number(item.id)}" data-status="rejected">Reject</button>` : statusPill(item.status)}</div></article>`))}
      ${adminSection("Review moderation", data.reviews.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.property_name)} · ${Number(item.rating)}/5</strong><p>${escapeHTML(item.student_name)} — ${escapeHTML(item.body)}</p>${statusPill(item.status)}</div><div class="moderation-actions">${item.status === "pending" ? `<button class="secondary-button" data-admin-action="moderate_review" data-id="${Number(item.id)}" data-status="approved">Approve</button><button class="secondary-button" data-admin-action="moderate_review" data-id="${Number(item.id)}" data-status="rejected">Reject</button>` : statusPill(item.status)}</div></article>`))}
      ${adminSection("Booking moderation", data.bookings.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.property_name)}</strong><p>${escapeHTML(item.student_name)} · ${escapeHTML(item.move_in_date)}</p>${statusPill(item.status)}</div><div class="moderation-actions">${item.status === "pending" ? `<button class="secondary-button" data-admin-action="moderate_booking" data-id="${Number(item.id)}" data-status="confirmed">Confirm</button><button class="secondary-button" data-admin-action="moderate_booking" data-id="${Number(item.id)}" data-status="rejected">Reject</button>` : statusPill(item.status)}</div></article>`))}
      ${adminSection("Reports", data.reports.map(item => `<article class="moderation-row"><div><strong>#${Number(item.id)} ${escapeHTML(item.target_type)} #${Number(item.target_id)}</strong><p>By ${escapeHTML(item.reporter_name)} · ${escapeHTML(item.reason)}</p>${statusPill(item.status)}</div><div class="moderation-actions">${item.status === "open" ? ["reviewed","actioned","dismissed"].map(status => `<button class="secondary-button" data-admin-action="review_report" data-id="${Number(item.id)}" data-status="${status}">${status}</button>`).join("") : ""}</div></article>`))}
      <h2 class="activity-subheading">Recent administrator activity</h2>${data.activity.length ? `<div class="activity-list">${data.activity.map(item => `<article class="activity-card"><div><strong>${escapeHTML(item.admin_name)} · ${escapeHTML(item.summary)}</strong><p>${escapeHTML(new Date(item.created_at).toLocaleString())}</p></div></article>`).join("")}</div>` : '<div class="empty-state"><p>No moderation activity recorded.</p></div>'}
      </section>`;
    bindAdminDashboard();
  }
  document.querySelector("#dashboardRole")?.addEventListener("change", event => {
    window.location.hash = `#/dashboard?role=${encodeURIComponent(event.target.value)}`;
  });
}

function adminSection(title, rows) {
  return `<section class="dashboard-panel"><h2>${title}</h2>${rows.length ? `<div class="moderation-list">${rows.join("")}</div>` : '<div class="empty-state"><p>Nothing to review.</p></div>'}</section>`;
}

function renderOwnerRequests(data) {
  const bookings = data.bookings.map(item => `<article class="activity-card"><div><h3>${escapeHTML(item.property_name)} · ${escapeHTML(item.student_name)}</h3><p>${escapeHTML(item.sharing_type)} · ${escapeHTML(item.move_in_date)} · ₹${formatPrice(item.monthly_rent)}/month</p>${statusPill(item.status)}</div>${item.status === "pending" ? `<div><button class="secondary-button" data-owner-request="booking" data-id="${Number(item.id)}" data-status="confirmed">Confirm</button><button class="secondary-button" data-owner-request="booking" data-id="${Number(item.id)}" data-status="rejected">Reject</button></div>` : ""}</article>`);
  const visits = data.visits.map(item => `<article class="activity-card"><div><h3>Visit · ${escapeHTML(item.property_name)} · ${escapeHTML(item.student_name)}</h3><p>${escapeHTML(new Date(String(item.requested_at).replace(" ", "T")).toLocaleString())} · ${escapeHTML(item.message || "")}</p>${statusPill(item.status)}</div>${item.status === "pending" ? `<div><button class="secondary-button" data-owner-request="visit" data-id="${Number(item.id)}" data-status="scheduled">Schedule</button><button class="secondary-button" data-owner-request="visit" data-id="${Number(item.id)}" data-status="declined">Decline</button></div>` : ""}</article>`);
  const rows = [...bookings, ...visits];
  return rows.length ? `<div class="activity-list">${rows.join("")}</div>` : '<div class="empty-state"><p>No booking or visit enquiries yet.</p></div>';
}

function bindReportForm() {
  document.querySelector("#reportForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    try {
      await dashboardAction({ action: "create_report", ...values });
      form.reset();
      showToast("Report submitted for administrator review.");
    } catch (error) { showToast(error.message); }
  });
}

function bindOwnerDashboard(data) {
  const form = document.querySelector("#ownerPropertyForm");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(form));
      await dashboardAction({ action: "save_property", ...values });
      showToast("Property saved.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  });
  document.querySelector("#resetPropertyForm").addEventListener("click", () => form.reset());
  document.querySelectorAll("[data-edit-property]").forEach(button => button.addEventListener("click", () => {
    const property = data.properties.find(item => Number(item.id) === Number(button.dataset.editProperty));
    if (!property) return;
    for (const [key, value] of Object.entries({
      id: property.id, name: property.name, city: property.city, area: property.area, price: property.price,
      image: property.image, description: property.description || "", gender: property.gender || "Co-living",
      property_type: property.property_type || "other", security_deposit: property.security_deposit || "",
      availability_status: property.availability_status || "unknown"
    })) form.elements[key].value = value ?? "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  document.querySelectorAll("[data-image-form]").forEach(imageForm => imageForm.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      await dashboardAction({ action: "add_image", property_id: imageForm.dataset.imageForm, image_url: new FormData(imageForm).get("image_url") });
      showToast("Property image added.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
  document.querySelectorAll("[data-room-form]").forEach(roomForm => roomForm.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      await dashboardAction({ action: "save_room", property_id: roomForm.dataset.roomForm, ...Object.fromEntries(new FormData(roomForm)) });
      showToast("Room availability saved.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
  document.querySelectorAll("[data-edit-room]").forEach(button => button.addEventListener("click", () => {
    const room = data.rooms.find(item => Number(item.id) === Number(button.dataset.editRoom));
    if (!room) return;
    const roomForm = document.querySelector(`[data-room-form="${Number(room.property_id)}"]`);
    if (!roomForm) return;
    for (const [key, value] of Object.entries({
      id: room.id, sharing_type: room.sharing_type, monthly_rent: room.monthly_rent || "",
      available_beds: room.available_beds, has_ac: room.has_ac === null ? "" : String(room.has_ac)
    })) roomForm.elements[key].value = value ?? "";
    roomForm.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  document.querySelectorAll("[data-remove-image]").forEach(button => button.addEventListener("click", async () => {
    try {
      await dashboardAction({ action: "remove_image", image_id: button.dataset.removeImage });
      showToast("Property image removed.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
  document.querySelectorAll("[data-verify-form]").forEach(verifyForm => verifyForm.addEventListener("submit", async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(verifyForm));
    try {
      await dashboardAction({ action: "submit_verification", property_id: verifyForm.dataset.verifyForm, owner_note: values.owner_note,
        documents: [{ type: values.document_type, reference: values.document_reference }] });
      showToast("Verification submitted for review.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
  document.querySelectorAll("[data-owner-request]").forEach(button => button.addEventListener("click", async () => {
    try {
      await dashboardAction({ action: "update_request", type: button.dataset.ownerRequest, id: button.dataset.id, status: button.dataset.status });
      showToast("Request status updated.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
}

function bindAdminDashboard() {
  document.querySelectorAll("[data-admin-action]").forEach(button => button.addEventListener("click", async () => {
    const note = window.prompt("Optional moderation note:") || "";
    try {
      await dashboardAction({ action: button.dataset.adminAction, id: button.dataset.id, status: button.dataset.status, note });
      showToast("Moderation action saved.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
  document.querySelectorAll("[data-assign-role]").forEach(button => button.addEventListener("click", async () => {
    const select = document.querySelector(`[data-role-user="${button.dataset.assignRole}"]`);
    try {
      await dashboardAction({ action: "assign_role", id: button.dataset.assignRole, role: select.value });
      showToast("Role assigned.");
      await renderDashboard();
    } catch (error) { showToast(error.message); }
  }));
}

async function renderNotifications() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Log in to see notifications</h1><p>Updates about your booking and visit requests are saved to your account.</p><button class="primary-button" id="notificationsLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#notificationsLogin").addEventListener("click", promptLogin);
    return;
  }
  app.innerHTML = '<div class="loading" role="status">Loading notifications…</div>';
  const result = await requestJSON("api/notifications.php");
  const notifications = result.notifications || [];
  updateNotificationCount(result.unread_count);
  app.innerHTML = `
    <section class="section container activity-page">
      <a class="back-link" href="#/">← Explore homes</a>
      <div class="section-heading">
        <div><h1>Notifications</h1><p>Updates for your Roomly booking and visit requests.</p></div>
        ${Number(result.unread_count) ? '<button class="secondary-button notification-mark-all" id="markAllNotifications" type="button">Mark all as read</button>' : ""}
      </div>
      ${notifications.length ? `<div class="notification-list">${notifications.map(item => `
        <article class="notification-card ${item.read_at ? "" : "unread"}">
          <div><h2>${escapeHTML(item.title)}</h2><p>${escapeHTML(item.message)}</p>
          <time>${escapeHTML(new Date(String(item.created_at).replace(" ", "T")).toLocaleString())}</time></div>
          <div class="notification-actions">
            ${item.property_id ? `<a class="card-link" href="#/property/${Number(item.property_id)}">View property</a>` : ""}
            ${!item.read_at ? `<button class="secondary-button" type="button" data-read-notification="${Number(item.id)}">Mark read</button>` : ""}
          </div>
        </article>`).join("")}</div>` : '<div class="empty-state"><p>You have no notifications yet.</p></div>'}
    </section>`;
  document.querySelector("#markAllNotifications")?.addEventListener("click", async event => {
    event.currentTarget.disabled = true;
    try {
      await requestJSON("api/notifications.php", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true })
      });
      await renderNotifications();
    } catch (error) {
      showToast(error.message);
      event.currentTarget.disabled = false;
    }
  });
  document.querySelectorAll("[data-read-notification]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await requestJSON("api/notifications.php", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: Number(button.dataset.readNotification) })
        });
        await renderNotifications();
      } catch (error) {
        showToast(error.message);
        button.disabled = false;
      }
    });
  });
}

async function renderAssistant() {
  let locations = [];
  try {
    const result = await requestJSON("api/assistant.php");
    locations = Array.isArray(result.locations) ? result.locations : [];
  } catch (error) {}
  app.innerHTML = `
    <section class="section container assistant-page">
      <a class="back-link" href="#/">← Explore homes</a>
      <div class="section-heading"><div><p class="eyebrow">Roomly Assistant</p><h1>Find a home that fits.</h1>
      <p>Tell me your budget, location and preferences. Recommendations come only from current Roomly property records.</p></div></div>
      <form class="assistant-form workflow-form" id="assistantForm">
        <label>What are you looking for?
          <textarea name="message" rows="3" maxlength="1000" placeholder="For example: girls PG in Baner under ₹10k with meals"></textarea>
        </label>
        <div class="assistant-filter-grid">
          <label>City or locality
            <input name="location" type="text" list="assistantLocations" maxlength="100" placeholder="Choose a listed location">
            <datalist id="assistantLocations">${locations.map(location => `<option value="${escapeHTML(location)}"></option>`).join("")}</datalist>
          </label>
          <label>Monthly budget (₹)
            <div class="budget-fields"><input name="min_budget" type="number" min="0" step="500" placeholder="Min"><input name="max_budget" type="number" min="0" step="500" placeholder="Max"></div>
          </label>
          <label>Accommodation preference
            <select name="gender"><option value="">Any</option><option value="Boys">Boys</option><option value="Girls">Girls</option><option value="Co-living">Co-living</option></select>
          </label>
          <label>Room sharing
            <select name="sharing"><option value="">Any</option><option value="single">Single</option><option value="double">Double sharing</option><option value="triple">Triple sharing</option><option value="dormitory">Dormitory</option></select>
          </label>
          <label>Meals
            <select name="food"><option value="">Any</option><option value="1">Available</option><option value="0">Not available</option></select>
          </label>
          <label>Air conditioning
            <select name="ac"><option value="">Any</option><option value="1">Available</option><option value="0">Not available</option></select>
          </label>
        </div>
        <button class="primary-button" type="submit">Find matching homes</button>
      </form>
      <div id="assistantResponse" class="assistant-response" aria-live="polite"></div>
    </section>`;
  document.querySelector("#assistantForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const button = form.querySelector('button[type="submit"]');
    const response = document.querySelector("#assistantResponse");
    button.disabled = true;
    response.innerHTML = '<p class="loading" role="status">Checking current property records…</p>';
    try {
      const result = await requestJSON("api/assistant.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: values.get("message"),
          preferences: {
            location: values.get("location"),
            min_budget: values.get("min_budget"),
            max_budget: values.get("max_budget"),
            gender: values.get("gender"),
            sharing: values.get("sharing"),
            food: values.get("food"),
            ac: values.get("ac")
          }
        })
      });
      response.innerHTML = `<p class="assistant-reply">${escapeHTML(result.reply)}</p>
        ${result.properties.length ? `<div class="property-grid">${result.properties.map(property => cardTemplate({
          ...property,
          id: Number(property.id),
          amenities: (property.amenity_names || "").split(", ").filter(Boolean)
        })).join("")}</div>` : ""}`;
    } catch (error) {
      response.innerHTML = `<p class="form-error">${escapeHTML(error.message)}</p>`;
    } finally {
      button.disabled = false;
    }
  });
}

async function loadNearbyPlaces(property) {
  const status = document.querySelector("#nearbyStatus");
  const mapElement = document.querySelector("#propertyMap");
  const list = document.querySelector("#nearbyPlaces");
  if (!status || !mapElement || !list) return;
  const cacheKey = `roomly-nearby-${property.id}`;
  let result = null;
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
    if (cached && Date.now() - cached.savedAt < 12 * 60 * 60 * 1000) result = cached.data;
  } catch (error) {}
  if (!result) {
    status.textContent = "Loading verified OpenStreetMap place data…";
    try {
      result = await requestJSON(`api/nearby.php?property_id=${encodeURIComponent(property.id)}`);
      if (result.available) {
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), data: result }));
        } catch (error) {}
      }
    } catch (error) {
      status.textContent = error.message || "Nearby place data is unavailable.";
      mapElement.classList.add("map-unavailable");
      return;
    }
  }
  if (document.querySelector("#propertyMap") !== mapElement) return;
  if (!result.available) {
    status.textContent = result.message || "Property location data is unavailable.";
    mapElement.classList.add("map-unavailable");
    mapElement.textContent = "Map unavailable until a location is provided.";
    return;
  }
  const center = result.center;
  if (!window.L) {
    status.textContent = "The map library did not load. Nearby place data is still available below.";
  } else {
    propertyLeafletMap = L.map(mapElement, { scrollWheelZoom: false }).setView([center.latitude, center.longitude], 14);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(propertyLeafletMap);
    const locationLabel = result.location_source === "nominatim"
      ? `${escapeHTML(property.name)} (approximate area)`
      : escapeHTML(property.name);
    L.marker([center.latitude, center.longitude]).addTo(propertyLeafletMap).bindPopup(locationLabel);
    result.places.forEach(place => {
      L.circleMarker([place.latitude, place.longitude], {
        radius: 7, color: "#dc5532", fillColor: "#ef6a45", fillOpacity: 0.9
      }).addTo(propertyLeafletMap).bindPopup(`${escapeHTML(place.name)} · ${escapeHTML(place.category)}`);
    });
    window.setTimeout(() => propertyLeafletMap?.invalidateSize(), 0);
  }
  const approximateLabel = result.location_source === "nominatim" ? "Approximate area center. " : "";
  status.textContent = result.places.length
    ? `${approximateLabel}${result.places.length} OpenStreetMap place${result.places.length === 1 ? "" : "s"} within ${Math.round(result.radius_meters / 1000)} km.`
    : `${approximateLabel}No matching nearby places are currently mapped in OpenStreetMap.`;
  list.innerHTML = result.places.map(place => `
    <li><span>${escapeHTML(place.name)}</span><small>${escapeHTML(place.category)}</small></li>`).join("");
}

function saveComparison() {
  localStorage.setItem("roomly-compare", JSON.stringify([...compareIds]));
}

function toggleComparison(id) {
  id = Number(id);
  if (compareIds.has(id)) {
    compareIds.delete(id);
    showToast("Property removed from comparison");
  } else if (compareIds.size >= 3) {
    showToast("Compare up to three properties");
    return;
  } else {
    compareIds.add(id);
    showToast("Property added to comparison");
  }
  saveComparison();
  renderCurrentRoute();
}

async function renderComparison() {
  if (!compareIds.size) {
    app.innerHTML = `
      <section class="container shortlist-empty">
        <div><h1>No homes to compare</h1>
        <p>Select up to three saved homes, or add properties from your shortlist.</p>
        <a class="primary-button" style="display:inline-grid;place-items:center;padding:0 20px;text-decoration:none;margin-top:10px" href="#/shortlist">Open shortlist</a></div>
      </section>`;
    return;
  }
  app.innerHTML = '<div class="loading">Loading comparison…</div>';
  const ids = [...compareIds].slice(0, 3);
  const homes = await Promise.all(ids.map(async id => {
    const response = await fetch(`api/property.php?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error("One of the compared properties could not be loaded.");
    return response.json();
  }));
  const lowestRent = Math.min(...homes.map(home => Number(home.starting_room_rent || home.price)));
  app.innerHTML = `
    <section class="section container comparison-page">
      <a class="back-link" href="#/shortlist">← Back to shortlist</a>
      <div class="section-heading"><div><p class="eyebrow">Side by side</p><h1>Compare homes</h1><p>Compare verified listing data and your estimated monthly costs.</p></div><span class="result-count">${homes.length}/3 homes</span></div>
      <div class="comparison-grid">
        ${homes.map(home => {
          const rent = Number(home.starting_room_rent || home.price);
          const deposit = Number(home.security_deposit || 0);
          const monthlyEstimate = rent + (home.food_available ? 2500 : 0) + (home.ac_available ? 800 : 0);
          const bestValue = rent === lowestRent;
          return `<article class="comparison-card ${bestValue ? "best-value" : ""}">
            ${bestValue ? '<span class="best-value-badge">Lowest rent</span>' : ""}
            <img src="${escapeHTML(home.image)}" alt="${escapeHTML(home.name)}">
            <h2>${escapeHTML(home.name)}</h2>
            <p class="comparison-location">${escapeHTML([home.area, home.city].filter(Boolean).join(", "))}</p>
            <dl>
              <div><dt>Monthly rent</dt><dd>₹${formatPrice(rent)}</dd></div>
              <div><dt>Security deposit</dt><dd>${deposit ? `₹${formatPrice(deposit)}` : "Not specified"}</dd></div>
              <div><dt>Rating</dt><dd>${home.rating ? `★ ${escapeHTML(home.rating)}` : "Not rated"}</dd></div>
              <div><dt>Sharing options</dt><dd>${home.room_options?.length ? escapeHTML(home.room_options.map(room => room.sharing_type).join(", ")) : "Not specified"}</dd></div>
              <div><dt>Food</dt><dd>${home.food_available === null ? "Not specified" : home.food_available ? "Available" : "Not available"}</dd></div>
              <div><dt>AC</dt><dd>${home.ac_available === null ? "Not specified" : home.ac_available ? "Available" : "Not available"}</dd></div>
              <div><dt>Amenities</dt><dd>${home.amenities?.length ? escapeHTML(home.amenities.join(", ")) : "Not specified"}</dd></div>
              <div><dt>Move-in estimate</dt><dd>₹${formatPrice(monthlyEstimate + deposit)}</dd></div>
            </dl>
            <button class="secondary-button" type="button" data-remove-compare="${Number(home.id)}">Remove</button>
          </article>`;
        }).join("")}
      </div>
    </section>`;
  document.querySelectorAll("[data-remove-compare]").forEach(button => {
    button.addEventListener("click", () => toggleComparison(Number(button.dataset.removeCompare)));
  });
}

function renderCalculator() {
  const query = new URLSearchParams((window.location.hash.split("?")[1] || ""));
  const rent = Number(query.get("rent"));
  const deposit = Number(query.get("deposit"));
  app.innerHTML = `
    <section class="section container calculator-page">
      <a class="back-link" href="#/">← Explore homes</a>
      <div class="section-heading"><div><p class="eyebrow">Plan your move</p><h1>Monthly cost estimator</h1><p>Enter your expected costs to estimate a monthly budget and the amount needed to move in.</p></div></div>
      <div class="calculator-layout">
        <form class="calculator-form" id="calculatorForm">
          <h2>Monthly expenses</h2>
          <label>Rent <span>₹ / month</span><input type="number" min="0" step="any" name="rent" data-monthly value="${Number.isFinite(rent) && rent >= 0 ? rent : 0}" required></label>
          <label>Food <span>₹ / month</span><input type="number" min="0" step="any" name="food" data-monthly value="0" required></label>
          <label>Electricity <span>₹ / month</span><input type="number" min="0" step="any" name="electricity" data-monthly value="0" required></label>
          <label>Maintenance <span>₹ / month</span><input type="number" min="0" step="any" name="maintenance" data-monthly value="0" required></label>
          <label>Internet <span>₹ / month</span><input type="number" min="0" step="any" name="internet" data-monthly value="0" required></label>
          <label>Transportation <span>₹ / month</span><input type="number" min="0" step="any" name="transport" data-monthly value="0" required></label>
          <label>Other monthly charges <span>₹ / month</span><input type="number" min="0" step="any" name="other" data-monthly value="0" required></label>
          <h2>Move-in costs</h2>
          <label>Security deposit <span>one-time ₹</span><input type="number" min="0" step="any" name="deposit" data-initial value="${Number.isFinite(deposit) && deposit >= 0 ? deposit : 0}" required></label>
          <label>Other one-time charges <span>₹</span><input type="number" min="0" step="any" name="movein" data-initial value="0" required></label>
        </form>
        <aside class="calculator-summary" aria-live="polite">
          <p class="eyebrow">Your estimate</p><h2 data-monthly-total>₹0</h2><p>estimated recurring monthly total</p>
          <hr><h3 data-movein-total>₹0</h3><p>estimated move-in amount, including the first month and one-time costs</p>
          <p class="form-note">This estimate uses only the amounts you enter; it is not a property quote. Confirm charges with the owner.</p>
        </aside>
      </div>
    </section>`;
  const form = document.querySelector("#calculatorForm");
  const updateTotals = () => {
    const inputs = [...form.querySelectorAll("input")];
    const invalid = inputs.some(input => !input.value || !Number.isFinite(Number(input.value)) || Number(input.value) < 0);
    const monthly = [...form.querySelectorAll("[data-monthly]")].reduce((sum, input) => sum + Number(input.value || 0), 0);
    const initial = [...form.querySelectorAll("[data-initial]")].reduce((sum, input) => sum + Number(input.value || 0), 0);
    document.querySelector("[data-monthly-total]").textContent = invalid ? "Enter valid amounts" : `₹${formatPrice(monthly)}`;
    document.querySelector("[data-movein-total]").textContent = invalid ? "Enter valid amounts" : `₹${formatPrice(monthly + initial)}`;
  };
  form.addEventListener("input", updateTotals);
  updateTotals();
}

async function renderShortlist() {
  app.innerHTML = '<div class="loading">Loading shortlist…</div>';
  let savedProperties = [];
  const savedUser = JSON.parse(localStorage.getItem("roomly-user") || "null");
  if (savedUser) {
    const response = await fetch("api/interest.php");
    if (!response.ok) throw new Error("Could not load your saved homes.");
    const result = await response.json();
    savedProperties = (result.properties || []).map(property => ({ ...property, id: Number(property.id) }));
  } else if (usingLocalFallback) {
    savedProperties = fallbackProperties.filter(property => shortlist.has(Number(property.id)));
  } else {
    const response = await fetch("api/properties.php?per_page=24");
    if (!response.ok) throw new Error("Could not load properties for your shortlist.");
    const result = await response.json();
    savedProperties = (result.items || []).filter(property => shortlist.has(Number(property.id)))
      .map(property => ({ ...property, id: Number(property.id) }));
  }
  if (!savedProperties.length) {
    app.innerHTML = `
      <section class="container shortlist-empty">
        <div>
          <div class="brand-mark small" style="margin:auto"></div>
          <h1>Your shortlist is empty</h1>
          <p>Save homes you like and they’ll appear here.</p>
          <a class="primary-button" style="display:inline-grid;place-items:center;padding:0 20px;text-decoration:none;margin-top:10px" href="#/">Explore homes</a>
        </div>
      </section>`;
    return;
  }
  app.innerHTML = `
    <section class="section container">
      <div class="section-heading">
        <div><h2>Your shortlist</h2><p>${savedProperties.length} saved ${savedProperties.length === 1 ? "home" : "homes"}</p></div>
        <button class="secondary-button shortlist-compare-button" id="openComparison" type="button">Compare ${compareIds.size || ""}</button>
      </div>
      <div class="property-grid">${savedProperties.map(property => `
        <div class="shortlist-property">
          ${cardTemplate(property)}
          <button class="secondary-button compare-toggle ${compareIds.has(Number(property.id)) ? "selected" : ""}" type="button" data-compare="${Number(property.id)}">
            ${compareIds.has(Number(property.id)) ? "✓ In comparison" : "+ Add to comparison"}
          </button>
        </div>`).join("")}</div>
    </section>`;
  document.querySelector("#openComparison").addEventListener("click", () => {
    window.location.hash = "#/compare";
  });
  document.querySelectorAll("[data-compare]").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      toggleComparison(Number(button.dataset.compare));
    });
  });
}

const roommateLifestyleOptions = [
  ["quiet", "Quiet home"], ["social", "Social"], ["tidy", "Tidy spaces"],
  ["guests_ok", "Guests are okay"], ["smoke_free", "Smoke-free"], ["pets_ok", "Pets are okay"], ["active", "Active lifestyle"]
];

function roommatePreferenceLabel(value) {
  const labels = {
    any: "No preference", private_room: "Private room", shared_room: "Shared room",
    no_preference: "No preference", vegetarian: "Vegetarian", non_vegetarian: "Non-vegetarian",
    vegan: "Vegan", flexible: "Flexible", early: "Early sleeper", regular: "Regular schedule",
    night_owl: "Night owl"
  };
  return labels[value] || value;
}

function roommateProfileSummary(profile) {
  const lifestyle = (profile.lifestyle_preferences || []).map(value => {
    const option = roommateLifestyleOptions.find(item => item[0] === value);
    return option ? option[1] : value;
  });
  return `
    <dl class="roommate-facts">
      <div><dt>Location</dt><dd>${escapeHTML([profile.locality, profile.city].filter(Boolean).join(", "))}</dd></div>
      <div><dt>Monthly budget</dt><dd>₹${formatPrice(profile.budget_min)}–₹${formatPrice(profile.budget_max)}</dd></div>
      <div><dt>College / workplace</dt><dd>${escapeHTML(profile.college_workplace || "Not specified")}</dd></div>
      <div><dt>Room sharing</dt><dd>${escapeHTML(roommatePreferenceLabel(profile.sharing_preference))}</dd></div>
      <div><dt>Food</dt><dd>${escapeHTML(roommatePreferenceLabel(profile.food_preference))}</dd></div>
      <div><dt>Sleeping schedule</dt><dd>${escapeHTML(roommatePreferenceLabel(profile.sleep_schedule))}</dd></div>
      <div class="roommate-facts-wide"><dt>Lifestyle preferences</dt><dd>${lifestyle.length ? lifestyle.map(escapeHTML).join(", ") : "Not specified"}</dd></div>
    </dl>
    ${profile.bio ? `<p class="roommate-bio">${escapeHTML(profile.bio)}</p>` : ""}`;
}

function roommateProfileForm(profile) {
  profile = profile || {};
  const lifestyle = profile.lifestyle_preferences || [];
  return `
    <form class="roommate-form" id="roommateProfileForm">
      <div class="roommate-form-grid">
        <label>Preferred city<input name="city" maxlength="100" required value="${escapeHTML(profile.city || "")}" placeholder="Pune"></label>
        <label>Preferred locality<input name="locality" maxlength="100" value="${escapeHTML(profile.locality || "")}" placeholder="Baner"></label>
        <label>Minimum monthly budget (₹)<input name="budget_min" type="number" min="0" max="10000000" step="1" required value="${profile.budget_min ?? ""}"></label>
        <label>Maximum monthly budget (₹)<input name="budget_max" type="number" min="0" max="10000000" step="1" required value="${profile.budget_max ?? ""}"></label>
        <label>College or workplace<input name="college_workplace" maxlength="180" value="${escapeHTML(profile.college_workplace || "")}" placeholder="Optional"></label>
        <label>Room sharing preference<select name="sharing_preference"><option value="any">No preference</option><option value="private_room">Private room</option><option value="shared_room">Shared room</option></select></label>
        <label>Food preference<select name="food_preference"><option value="no_preference">No preference</option><option value="vegetarian">Vegetarian</option><option value="non_vegetarian">Non-vegetarian</option><option value="vegan">Vegan</option></select></label>
        <label>Sleeping schedule<select name="sleep_schedule"><option value="flexible">Flexible</option><option value="early">Early sleeper</option><option value="regular">Regular schedule</option><option value="night_owl">Night owl</option></select></label>
      </div>
      <fieldset class="roommate-preferences"><legend>Lifestyle preferences</legend>
        ${roommateLifestyleOptions.map(([value, label]) => `<label><input type="checkbox" name="lifestyle_preferences" value="${value}" ${lifestyle.includes(value) ? "checked" : ""}>${label}</label>`).join("")}
      </fieldset>
      <label>About you<textarea name="bio" rows="4" maxlength="1000" placeholder="Share a little about your routine and what makes a good home for you.">${escapeHTML(profile.bio || "")}</textarea></label>
      <p class="form-note">Your public profile shows these preferences and your first name only. Contact details are never included.</p>
      <button class="primary-button" type="submit">Save roommate profile</button>
    </form>`;
}

async function renderRoommateProfileForm() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Create your roommate profile</h1><p>Log in first to save your preferences and find compatible roommates.</p><button class="primary-button" id="roommateLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#roommateLogin").addEventListener("click", promptLogin);
    return;
  }
  const result = await requestJSON("api/roommates.php?action=me");
  app.innerHTML = `<section class="section container roommate-page"><a class="back-link" href="#/roommates">← Back to matches</a><div class="section-heading"><div><p class="eyebrow">Roommate matching</p><h1>Your roommate profile</h1><p>Only your first name and these preferences are public. Email and phone stay private.</p></div></div>${roommateProfileForm(result.profile)}</section>`;
  const form = document.querySelector("#roommateProfileForm");
  ["sharing_preference", "food_preference", "sleep_schedule"].forEach(name => {
    const defaults = { sharing_preference: "any", food_preference: "no_preference", sleep_schedule: "flexible" };
    form.elements[name].value = result.profile?.[name] || defaults[name];
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const data = new FormData(form);
    const body = Object.fromEntries(data.entries());
    body.lifestyle_preferences = data.getAll("lifestyle_preferences");
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save_profile", ...body }) });
      showToast("Roommate profile saved.");
      window.location.hash = "#/roommates";
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  });
}

function roommateCard(item) {
  const profile = item.profile;
  const pendingMessage = item.request_status === "pending"
    ? (item.request_direction === "sent" ? "Request pending" : "They sent you a request")
    : "";
  const requestButton = item.request_status
    ? `<a class="secondary-button roommate-action-button" href="#/connections">${escapeHTML(pendingMessage || "View connection")}</a>`
    : `<button class="primary-button roommate-action-button" type="button" data-roommate-request="${Number(profile.user_id)}">Send connection request</button>`;
  return `<article class="roommate-card">
    <div class="roommate-card-heading"><div><p class="eyebrow">Roommate match</p><h2>${escapeHTML(profile.name)}</h2><p>${escapeHTML([profile.locality, profile.city].filter(Boolean).join(", "))}</p></div><strong class="match-score">${Number(item.match.score)}<small>% match</small></strong></div>
    <p class="roommate-budget">₹${formatPrice(profile.budget_min)}–₹${formatPrice(profile.budget_max)} / month</p>
    <p class="roommate-summary-line">${escapeHTML(profile.college_workplace || "College / workplace not specified")} · ${escapeHTML(roommatePreferenceLabel(profile.sharing_preference))}</p>
    <div class="match-reasons">${item.match.breakdown.filter(row => row.status === "match" || row.status === "strong match" || row.status === "partial match").slice(0, 3).map(row => `<span>${escapeHTML(row.criterion)} · ${Number(row.points)} / ${Number(row.weight)}</span>`).join("") || "<span>See breakdown for compared preferences</span>"}</div>
    <div class="roommate-card-actions"><a class="card-link" href="#/roommate/${Number(profile.user_id)}">View profile</a>${requestButton}</div>
  </article>`;
}

async function renderRoommates() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Find a roommate</h1><p>Log in and create a profile to see compatible people.</p><button class="primary-button" id="roommateLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#roommateLogin").addEventListener("click", promptLogin);
    return;
  }
  app.innerHTML = '<div class="loading" role="status">Finding compatible roommates…</div>';
  try {
    const result = await requestJSON("api/roommates.php?action=discover");
    app.innerHTML = `<section class="section container roommate-page">
      <div class="section-heading"><div><p class="eyebrow">Roommate matching</p><h1>People who could fit</h1><p>Matches are calculated from saved profile details, not sample or generated people.</p></div><a class="secondary-button roommate-header-button" href="#/roommate-profile">Edit my profile</a></div>
      <details class="algorithm-note"><summary>How match scores work</summary><p>City (30), locality (10), budget overlap (20), college/workplace (15), sharing (10), food (5), sleeping schedule (5) and lifestyle (5) are weighted out of 100. Exact matches earn their listed weight; budget and lifestyle earn proportionate points. Scores are normalized over criteria both profiles supplied; missing optional details are shown as not provided and do not lower the score.</p></details>
      ${result.matches.length ? `<div class="roommate-grid">${result.matches.map(roommateCard).join("")}</div>` : `<div class="empty-state"><h3>No matching profiles yet</h3><p>Roommate profiles appear here when people create them. You can update your preferences and check again later.</p><a class="secondary-button roommate-header-button" href="#/roommate-profile">Update profile</a></div>`}
    </section>`;
    document.querySelectorAll("[data-roommate-request]").forEach(button => button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "request", user_id: Number(button.dataset.roommateRequest) }) });
        showToast("Connection request sent.");
        await renderRoommates();
      } catch (error) {
        showToast(error.message);
        button.disabled = false;
      }
    }));
  } catch (error) {
    if (error.profile_required) {
      app.innerHTML = `<section class="section container roommate-page"><div class="empty-state"><h1>Create your roommate profile first</h1><p>Your city and budget are needed to calculate matches.</p><a class="primary-button roommate-header-button" href="#/roommate-profile">Create profile</a></div></section>`;
    } else {
      throw error;
    }
  }
}

async function renderRoommatePublicProfile(userId) {
  app.innerHTML = '<div class="loading" role="status">Loading roommate profile…</div>';
  const result = await requestJSON(`api/roommates.php?action=profile&id=${encodeURIComponent(userId)}`);
  const profile = result.profile;
  const self = Number(profile.user_id) === Number(JSON.parse(localStorage.getItem("roomly-user") || "{}").id);
  app.innerHTML = `<section class="section container roommate-page">
    <a class="back-link" href="#/roommates">← Back to matches</a>
    <article class="roommate-public-card"><p class="eyebrow">Roommate profile</p><h1>${escapeHTML(profile.name)}</h1><p class="roommate-summary-line">${escapeHTML([profile.locality, profile.city].filter(Boolean).join(", "))}</p>
      ${roommateProfileSummary(profile)}
      <p class="privacy-note">Contact information is private. A connection must be accepted before either person can message.</p>
      ${!self ? `<div class="roommate-public-actions"><button class="primary-button" id="publicConnect" type="button">Send connection request</button><button class="secondary-button" id="publicReport" type="button">Report profile</button><button class="secondary-button" id="publicBlock" type="button">Block profile</button></div>` : `<a class="secondary-button roommate-header-button" href="#/roommate-profile">Edit your profile</a>`}
    </article>
  </section>`;
  document.querySelector("#publicConnect")?.addEventListener("click", async event => {
    if (!isLoggedIn()) return promptLogin();
    event.currentTarget.disabled = true;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "request", user_id: Number(profile.user_id) }) });
      showToast("Connection request sent.");
      event.currentTarget.textContent = "Request sent";
    } catch (error) {
      showToast(error.message);
      event.currentTarget.disabled = false;
    }
  });
  document.querySelector("#publicBlock")?.addEventListener("click", async event => {
    if (!isLoggedIn()) return promptLogin();
    if (!window.confirm(`Block ${profile.name}? Their profile and messages will no longer be available to you.`)) return;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "block", user_id: Number(profile.user_id) }) });
      showToast("Profile blocked.");
      window.location.hash = "#/roommates";
    } catch (error) { showToast(error.message); }
  });
  document.querySelector("#publicReport")?.addEventListener("click", async () => {
    if (!isLoggedIn()) return promptLogin();
    const reason = window.prompt("Report reason: harassment, spam, inappropriate, safety, or other", "other");
    if (!reason) return;
    const details = window.prompt("Optional details (up to 1,000 characters)", "") || "";
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "report", user_id: Number(profile.user_id), reason: reason.trim().toLowerCase(), details }) });
      showToast("Report submitted for review.");
    } catch (error) { showToast(error.message); }
  });
}

async function renderConnections() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Your roommate connections</h1><p>Log in to manage connection requests and messages.</p><button class="primary-button" id="connectionsLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#connectionsLogin").addEventListener("click", promptLogin);
    return;
  }
  const result = await requestJSON("api/roommates.php?action=connections");
  const userId = Number(JSON.parse(localStorage.getItem("roomly-user") || "{}").id);
  const name = row => Number(row.requester_id) === userId ? row.recipient_name : row.requester_name;
  const location = row => Number(row.requester_id) === userId
    ? [row.recipient_locality, row.recipient_city].filter(Boolean).join(", ")
    : [row.requester_locality, row.requester_city].filter(Boolean).join(", ");
  const items = result.connections || [];
  app.innerHTML = `<section class="section container roommate-page">
    <div class="section-heading"><div><p class="eyebrow">Roommate matching</p><h1>Connections & requests</h1><p>Accept a request to unlock private messaging.</p></div><a class="secondary-button roommate-header-button" href="#/notifications">Notifications</a></div>
    ${items.length ? `<div class="activity-list roommate-connection-list">${items.map(row => {
      const outgoing = Number(row.requester_id) === userId;
      const otherId = outgoing ? Number(row.recipient_id) : Number(row.requester_id);
      const actions = row.status === "pending"
        ? (outgoing
          ? `<button class="secondary-button" type="button" data-connection-cancel="${Number(row.id)}">Cancel request</button>`
          : `<button class="primary-button" type="button" data-connection-response="${Number(row.id)}" data-response="accepted">Accept</button><button class="secondary-button" type="button" data-connection-response="${Number(row.id)}" data-response="rejected">Decline</button>`)
        : row.status === "accepted"
          ? `<a class="primary-button roommate-inline-button" href="#/messages/${otherId}">Message</a><button class="secondary-button" type="button" data-connection-block="${otherId}">Block</button>`
          : "";
      return `<article class="activity-card roommate-connection-card"><div><h2>${escapeHTML(name(row))}</h2><p>${escapeHTML(location(row) || "Location not specified")}</p>${row.message ? `<p>“${escapeHTML(row.message)}”</p>` : ""}<p>Status: <strong>${escapeHTML(row.status)}</strong>${outgoing && row.status === "pending" ? " · Sent by you" : ""}</p></div><div class="roommate-connection-actions">${actions}</div></article>`;
    }).join("")}</div>` : `<div class="empty-state"><h3>No connection requests yet</h3><p>Find profiles that fit your needs and send a connection request.</p><a class="primary-button roommate-header-button" href="#/roommates">Browse roommates</a></div>`}
  </section>`;
  document.querySelectorAll("[data-connection-response]").forEach(button => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "respond", connection_id: Number(button.dataset.connectionResponse), status: button.dataset.response }) });
      await renderConnections();
    } catch (error) { showToast(error.message); button.disabled = false; }
  }));
  document.querySelectorAll("[data-connection-cancel]").forEach(button => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", connection_id: Number(button.dataset.connectionCancel) }) });
      await renderConnections();
    } catch (error) { showToast(error.message); button.disabled = false; }
  }));
  document.querySelectorAll("[data-connection-block]").forEach(button => button.addEventListener("click", async () => {
    if (!window.confirm("Block this person? You will no longer see their profile or exchange messages.")) return;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "block", user_id: Number(button.dataset.connectionBlock) }) });
      showToast("Profile blocked.");
      await renderConnections();
    } catch (error) { showToast(error.message); }
  }));
}

async function renderRoommateMessages(userId) {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Private messages</h1><p>Log in to continue to your conversations.</p><button class="primary-button" id="messagesLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#messagesLogin").addEventListener("click", promptLogin);
    return;
  }
  const result = await requestJSON(`api/roommates.php?action=messages&user_id=${encodeURIComponent(userId)}`);
  app.innerHTML = `<section class="section container roommate-page">
    <a class="back-link" href="#/connections">← Back to connections</a>
    <div class="section-heading"><div><p class="eyebrow">Private conversation</p><h1>${escapeHTML(result.user.name)}</h1><p>Messages are visible only to you and your accepted connection.</p></div></div>
    <div class="message-thread" id="messageThread">${result.messages.length ? result.messages.map(message => `<article class="message-bubble ${Number(message.sender_id) === Number(JSON.parse(localStorage.getItem("roomly-user") || "{}").id) ? "message-own" : ""}"><p>${escapeHTML(message.body)}</p><time>${escapeHTML(new Date(String(message.created_at).replace(" ", "T")).toLocaleString())}</time></article>`).join("") : '<p class="form-note">No messages yet. Start the conversation.</p>'}</div>
    <form class="roommate-form message-form" id="roommateMessageForm"><label>Message<textarea name="body" rows="3" maxlength="2000" required placeholder="Write a message"></textarea></label><button class="primary-button" type="submit">Send message</button></form>
  </section>`;
  const thread = document.querySelector("#messageThread");
  thread.scrollTop = thread.scrollHeight;
  document.querySelector("#roommateMessageForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form).get("body").trim();
    const button = form.querySelector("button[type=submit]");
    if (!body) return;
    button.disabled = true;
    try {
      await requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "message", user_id: Number(userId), body }) });
      await renderRoommateMessages(userId);
    } catch (error) { showToast(error.message); button.disabled = false; }
  });
}

async function renderRoommateNotifications() {
  if (!isLoggedIn()) {
    app.innerHTML = `<section class="container shortlist-empty"><div><h1>Notifications</h1><p>Log in to see roommate activity.</p><button class="primary-button" id="notificationsLogin" type="button">Log in</button></div></section>`;
    document.querySelector("#notificationsLogin").addEventListener("click", promptLogin);
    return;
  }
  const result = await requestJSON("api/roommates.php?action=notifications");
  const labels = { connection_request: "sent you a connection request", connection_accepted: "accepted your connection request", message: "sent you a message" };
  app.innerHTML = `<section class="section container roommate-page"><div class="section-heading"><div><p class="eyebrow">Roommate matching</p><h1>Notifications</h1><p>Updates about your roommate requests and messages.</p></div><a class="secondary-button roommate-header-button" href="#/connections">Connections</a></div>
    ${result.notifications.length ? `<div class="activity-list">${result.notifications.map(item => `<a class="activity-card notification-card ${item.read_at ? "" : "notification-unread"}" href="${item.type === "message" && item.actor_id ? `#/messages/${Number(item.actor_id)}` : "#/connections"}"><div><h2>${escapeHTML(item.actor_name || "A roommate")}</h2><p>${escapeHTML(labels[item.type] || "updated a roommate connection")}</p><time>${escapeHTML(new Date(String(item.created_at).replace(" ", "T")).toLocaleString())}</time></div>${item.read_at ? "" : '<span class="notification-dot" aria-label="Unread"></span>'}</a>`).join("")}</div>` : '<div class="empty-state"><p>You are all caught up. New requests and messages will appear here.</p></div>'}
  </section>`;
  if (result.notifications.some(item => !item.read_at)) {
    requestJSON("api/roommates.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "mark_notifications" }) }).catch(() => {});
  }
}

async function renderCurrentRoute() {
  if (propertyLeafletMap) {
    propertyLeafletMap.remove();
    propertyLeafletMap = null;
  }
  const hash = window.location.hash || "#/";
  const detailMatch = hash.match(/^#\/property\/(\d+)$/);
  const roommateMatch = hash.match(/^#\/roommate\/(\d+)$/);
  const messagesMatch = hash.match(/^#\/messages\/(\d+)$/);
  try {
    if (detailMatch) await renderDetail(detailMatch[1]);
    else if (roommateMatch) await renderRoommatePublicProfile(roommateMatch[1]);
    else if (messagesMatch) await renderRoommateMessages(messagesMatch[1]);
    else if (hash === "#/shortlist") await renderShortlist();
    else if (hash === "#/compare") await renderComparison();
    else if (hash.startsWith("#/property-notifications")) await renderNotifications();
    else if (hash.startsWith("#/assistant")) await renderAssistant();
    else if (hash.startsWith("#/activity")) await renderActivity();
    else if (hash.startsWith("#/dashboard")) await renderDashboard();
    else if (hash === "#/roommates") await renderRoommates();
    else if (hash === "#/roommate-profile") await renderRoommateProfileForm();
    else if (hash === "#/connections") await renderConnections();
    else if (hash === "#/notifications") await renderRoommateNotifications();
    else if (hash.startsWith("#/calculator")) renderCalculator();
    else await renderHome();
  } catch (error) {
    app.innerHTML = `<section class="container error-state"><h1>We couldn’t load this page</h1><p>${escapeHTML(error.message)}</p><a class="card-link" href="#/">Back to explore</a></section>`;
  }
  document.querySelectorAll("[data-shortlist]").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      toggleShortlist(Number(button.dataset.shortlist));
    });
  });
  document.querySelectorAll(".nav-links a").forEach(link => link.classList.remove("active"));
  const activeLink = hash === "#/shortlist"
    ? document.querySelector('.nav-links a[href="#/shortlist"]')
    : hash === "#/compare"
      ? document.querySelector('.nav-links a[href="#/compare"]')
      : hash.startsWith("#/activity")
      ? document.querySelector('.nav-links a[href="#/activity"]')
      : hash.startsWith("#/roommate") || hash.startsWith("#/messages") || hash === "#/connections"
      ? document.querySelector('.nav-links a[href="#/roommates"]')
      : hash.startsWith("#/property-notifications")
      ? document.querySelector('.nav-links a[href="#/property-notifications"]')
      : hash.startsWith("#/assistant")
      ? document.querySelector('.nav-links a[href="#/assistant"]')
      : hash === "#/notifications"
      ? document.querySelector('.nav-links a[href="#/notifications"]')
      : hash.startsWith("#/calculator")
        ? document.querySelector('.nav-links a[href="#/calculator"]')
        : hash.startsWith("#/dashboard")
          ? document.querySelector('.nav-links a[href="#/dashboard"]')
        : document.querySelector('.nav-links a[href="#/"]');
  activeLink?.classList.add("active");
}

document.querySelector("#loginButton").addEventListener("click", () => {
  loginModal.hidden = false;
  document.querySelector("#authEmail").focus();
});
document.querySelector("#modalClose").addEventListener("click", () => { loginModal.hidden = true; });
loginModal.addEventListener("click", event => {
  if (event.target === loginModal) loginModal.hidden = true;
});
document.querySelector("#authForm").addEventListener("submit", event => {
  event.preventDefault();
  const name = document.querySelector("#authName").value.trim();
  const email = document.querySelector("#authEmail").value.trim();
  const password = document.querySelector("#authPassword").value;
  if (!email || password.length < 6) return;
  fetch("api/auth.php", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      action: name ? "signup" : "login",
      name,
      email,
      password,
      role: document.querySelector("#authRole").value
    }).toString()
  })
    .then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed");
      localStorage.setItem("roomly-user", JSON.stringify(result.user));
      document.querySelector("#dashboardLink").hidden = false;
      if (result.csrf_token) {
        csrfToken = result.csrf_token;
        localStorage.setItem("roomly-csrf", csrfToken);
      }
      document.querySelector("#loginButton").textContent = `Hi, ${result.user.name.split(" ")[0]}`;
      loginModal.hidden = true;
      showToast(name ? "Account created" : "You’re logged in");
      syncServerShortlist();
      syncNotifications();
    })
    .catch(error => showToast(error.message));
});

document.querySelector("#authName").addEventListener("input", event => {
  const signup = Boolean(event.target.value.trim());
  document.querySelector("#accountRoleLabel").hidden = !signup;
  document.querySelector("#nameLabel").textContent = signup ? "(required for signup)" : "(optional)";
});

document.querySelector("#menuButton").addEventListener("click", event => {
  const open = document.querySelector("#navLinks").classList.toggle("open");
  event.currentTarget.setAttribute("aria-expanded", String(open));
});

window.addEventListener("hashchange", renderCurrentRoute);
updateShortlistCount();

const savedUser = JSON.parse(localStorage.getItem("roomly-user") || "null");
if (savedUser) {
  document.querySelector("#loginButton").textContent = savedUser.name ? `Hi, ${savedUser.name.split(" ")[0]}` : "My account";
  document.querySelector("#dashboardLink").hidden = false;
}
syncServerShortlist();
syncNotifications();
renderCurrentRoute();
