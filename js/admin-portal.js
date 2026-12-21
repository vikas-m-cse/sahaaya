/**
 * SAHAAYA — Platform Admin Portal Controller
 */

document.addEventListener("DOMContentLoaded", async () => {
  // 1. Authenticate Guard
  const session = await SahaayaAuth.checkAuthGuard("admin");
  if (!session) return;

  // Render the authenticated administrator, not the static demo persona.
  const adminName = document.getElementById("adminName");
  const adminAvatar = document.getElementById("adminAvatar");
  if (adminName) adminName.textContent = session.name || "Administrator";
  if (adminAvatar) adminAvatar.textContent = session.avatar_initials || "AD";

  // DOM References
  const logoutBtn = document.getElementById("logoutBtn");
  const exportReportBtn = document.getElementById("exportReportBtn");

  logoutBtn.addEventListener("click", () => SahaayaAuth.logout());
  exportReportBtn.addEventListener("click", () => window.print());

  // State
  let allHomes = [];
  let allUsers = [];
  let allVolunteers = [];
  let allProfiles = [];
  let allOpportunities = [];
  let allApplications = [];
  let allAttendance = [];

  // Tab Switching
  const tabButtons = document.querySelectorAll(".portal-tab-btn");
  const tabContents = document.querySelectorAll(".portal-tab-content");

  function switchTab(tabId) {
    tabButtons.forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === tabId);
    });
    tabContents.forEach(content => {
      content.classList.toggle("active", content.id === `tab-${tabId}`);
    });
  }

  tabButtons.forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // 2. Fetch Initial Data
  async function loadData() {
    allHomes = await SahaayaDB.getHomes();
    allUsers = await SahaayaDB.getUsers();
    allVolunteers = allUsers.filter(u => u.role === "volunteer");
    allOpportunities = await SahaayaDB.getOpportunities();
    allApplications = await SahaayaDB.getApplications();

    // Fetch profiles for volunteers
    allProfiles = [];
    for (const v of allVolunteers) {
      const p = await SahaayaDB.getVolunteerProfileByUserId(v.id);
      if (p) allProfiles.push(p);
    }

    renderKPIs();
    renderVerificationQueue();
    renderVolunteerDirectory();
    renderPipelineTable();
    renderAllHomesTable();
  }

  // 3. Render KPIs
  function renderKPIs() {
    const pendingHomes = allHomes.filter(h => [SAHAAYA_CONFIG.HOME_STATUS.PENDING, SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED].includes(h.verification_status));
    const totalHours = allProfiles.reduce((sum, p) => sum + (parseFloat(p.total_hours) || 0), 0);

    document.getElementById("kpiPlatformHours").textContent = totalHours.toFixed(1);
    document.getElementById("kpiHomesCount").textContent = allHomes.length;
    document.getElementById("kpiVolunteersCount").textContent = allVolunteers.length;
    document.getElementById("kpiPendingVerification").textContent = pendingHomes.length;

    document.getElementById("countPendingQueue").textContent = pendingHomes.length;
  }

  // 4. Render Verification Queue
  function renderVerificationQueue() {
    const container = document.getElementById("verificationQueueContainer");
    container.innerHTML = "";
    const queueHomes = allHomes.filter(home => [SAHAAYA_CONFIG.HOME_STATUS.PENDING, SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED].includes(home.verification_status));
    const heading = document.createElement("div");
    heading.className = "verification-section-heading";
    heading.innerHTML = `<div><span>PARTNER APPLICATIONS</span><h2>Home onboarding & document review</h2><p>Review the home application first. If accepted, request documents; approve the home only after checking the submitted proof.</p></div><div class="verification-total"><strong>${queueHomes.length}</strong><span>IN REVIEW</span></div>`;
    container.appendChild(heading);
    if (!queueHomes.length) {
      container.innerHTML += `<div class="empty-state"><div class="empty-state-icon">✓</div><h4>No homes waiting for review</h4><p>New care-home applications will appear here.</p></div>`;
      return;
    }
    const grid = document.createElement("div");
    grid.className = "portal-grid admin-verification-list";
    queueHomes.forEach(home => {
      const docs = Array.isArray(home.verification_documents) ? home.verification_documents : [];
      const documentStage = home.verification_status === SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED;
      const required = [["legal_registration","Legal registration proof"],["address_proof","Home address proof"],["safety_policy","Resident safety / safeguarding policy"]];
      const missing = required.filter(([kind]) => !docs.some(doc => doc.kind === kind));
      const card = document.createElement("article");
      card.className = "portal-card admin-verify-card";
      const facts = [["COORDINATOR",home.contact_person || "Not provided"],["CONTACT",home.contact_phone || "Not provided"],["RESIDENT CAPACITY",home.resident_count ? String(home.resident_count) : "Not provided"],["AREA",home.area || "Not provided"]];
      card.innerHTML = `
        <div class="admin-review-top"><div><span class="admin-review-kicker">CARE HOME APPLICATION</span><h3>${SahaayaUI.escapeHtml(home.name || "Unnamed residence")}</h3><p class="admin-review-location">${SahaayaUI.escapeHtml([home.area,home.address].filter(Boolean).join(" · "))}</p></div><span class="admin-review-status"><i></i>${documentStage ? "Documents requested" : "Application pending"}</span></div>
        <div class="admin-review-details">${facts.map(([label,value])=>`<div class="admin-review-detail"><small>${SahaayaUI.escapeHtml(label)}</small><strong>${SahaayaUI.escapeHtml(value)}</strong></div>`).join("")}</div>
        <div class="admin-review-description"><small>ABOUT THIS RESIDENCE</small><p>${SahaayaUI.escapeHtml(home.description || "No description provided.")}</p></div>
        ${documentStage ? `
          <div class="admin-trust-evidence"><strong>Submitted documents (${docs.length})</strong>
            ${docs.length ? docs.map((doc,index)=>`<button type="button" class="admin-evidence-link" data-doc-index="${index}">${SahaayaUI.escapeHtml(doc.label || doc.file_name || "Uploaded document")} <span>View securely ↗</span></button>`).join("") : "<p>No documents uploaded yet.</p>"}
            <p>${missing.length ? "Still required: " + missing.map(item=>item[1]).join(", ") : "All required documents are submitted. Inspect them before final approval."}</p>
          </div>
          <div class="admin-review-footer"><span>Final approval depends on submitted documents, not a compatibility score.</span><div class="admin-verify-actions"><button class="btn-danger btn-sm decline-home-btn" data-home-id="${SahaayaUI.escapeHtml(home.id)}">Not approved</button><button class="btn-primary btn-sm final-verify-home-btn" data-home-id="${SahaayaUI.escapeHtml(home.id)}" data-name="${SahaayaUI.escapeHtml(home.name || "This home")}" ${missing.length ? "disabled" : ""}>Approve verified home →</button></div></div>
        ` : `
          <div class="admin-review-footer"><span>Review the basic application first. The home can upload documents after this step.</span><div class="admin-verify-actions"><button class="btn-danger btn-sm decline-home-btn" data-home-id="${SahaayaUI.escapeHtml(home.id)}">Decline application</button><button class="btn-primary btn-sm request-documents-btn" data-home-id="${SahaayaUI.escapeHtml(home.id)}" data-name="${SahaayaUI.escapeHtml(home.name || "This home")}">Accept application · Request documents →</button></div></div>
        `}
      `;
      grid.appendChild(card);
      card.querySelectorAll(".admin-evidence-link").forEach(button => button.addEventListener("click", async () => {
        const doc = docs[Number(button.dataset.docIndex)];
        try {
          const { data, error } = await window._supabaseClient.storage.from("home-verification").createSignedUrl(doc.path, 60);
          if (error) throw error;
          window.open(data.signedUrl, "_blank", "noopener");
        } catch (error) { SahaayaUI.showToast(error.message || "Could not open evidence.", "error"); }
      }));
    });
    container.appendChild(grid);
    grid.querySelectorAll(".request-documents-btn").forEach(btn => btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await SahaayaDB.updateHomeStatus(btn.dataset.homeId, SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED, "Initial application accepted. Please submit verification documents.");
        SahaayaUI.showToast(btn.dataset.name + " can now submit verification documents.", "success");
        await loadData();
      } catch (error) { btn.disabled = false; SahaayaUI.showToast(error.message || "Could not update application.", "error"); }
    }));
    grid.querySelectorAll(".final-verify-home-btn").forEach(btn => btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await SahaayaDB.updateHomeStatus(btn.dataset.homeId, SAHAAYA_CONFIG.HOME_STATUS.VERIFIED, "Documents reviewed and verified by platform admin.");
        SahaayaUI.showToast(btn.dataset.name + " is now an approved Sahaaya partner.", "success");
        await loadData();
      } catch (error) { btn.disabled = false; SahaayaUI.showToast(error.message || "Could not approve home.", "error"); }
    }));
    grid.querySelectorAll(".decline-home-btn").forEach(btn => btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await SahaayaDB.updateHomeStatus(btn.dataset.homeId, SAHAAYA_CONFIG.HOME_STATUS.REJECTED, "Home application or submitted documents were not approved by platform admin.");
        SahaayaUI.showToast("Home application not approved.", "info");
        await loadData();
      } catch (error) { btn.disabled = false; SahaayaUI.showToast(error.message || "Could not decline home.", "error"); }
    }));
  }
  // 5. Render Volunteer Directory
  function renderVolunteerDirectory() {
    const tbody = document.getElementById("volunteersTableBody");
    tbody.innerHTML = "";

    allVolunteers.forEach(v => {
      const profile = allProfiles.find(p => p.user_id === v.id) || { total_hours: 0, completed_count: 0, interests: [], availability: [] };

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <strong>${SahaayaUI.escapeHtml(v.name)}</strong><br>
          <small style="color: var(--portal-muted);">Joined ${new Date(v.created_at).toLocaleDateString()}</small>
        </td>
        <td>
          ${SahaayaUI.escapeHtml(v.phone)}<br>
          <small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(v.email)}</small>
        </td>
        <td>
          <div style="display: flex; gap: 4px; flex-wrap: wrap;">
            ${(profile.interests || []).map(i => `<span class="cat-pill" style="font-size: 10px; padding: 2px 6px;">${SahaayaUI.escapeHtml(i)}</span>`).join("") || "General"}
          </div>
        </td>
        <td>
          <span style="font-size: 11px; color: var(--portal-muted);">
            ${(profile.availability || []).length} active window(s)
          </span>
        </td>
        <td><strong style="color: var(--portal-primary); font-size: 14px;">${(profile.total_hours || 0).toFixed(1)} hrs</strong></td>
        <td>${profile.completed_count || 0} sessions</td>
      `;
      tbody.appendChild(tr);
    });
  }

  // 6. Render Application Pipeline
  function renderPipelineTable() {
    const tbody = document.getElementById("pipelineTableBody");
    tbody.innerHTML = "";

    allApplications.forEach(app => {
      const volunteer = allUsers.find(u => u.id === app.volunteer_id) || { name: "Volunteer" };
      const opp = allOpportunities.find(o => o.id === app.opportunity_id);
      const home = allHomes.find(h => h.id === opp?.home_id) || { name: "Senior Care Home" };

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${SahaayaUI.escapeHtml(volunteer.name)}</strong></td>
        <td>
          <strong>${SahaayaUI.escapeHtml(opp?.title || "Requirement")}</strong><br>
          <small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(home.name)}</small>
        </td>
        <td>
          <span class="match-pill match-high" style="font-size: 10px;">★ ${SahaayaUI.escapeHtml(app.match_score)}%</span>
        </td>
        <td>${SahaayaUI.getStatusBadge(app.status)}</td>
        <td><small>${new Date(app.applied_at).toLocaleDateString()}</small></td>
        <td><small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(app.coordinator_note || "—")}</small></td>
      `;
      tbody.appendChild(tr);
    });
  }

  // 7. Render All Homes Table
  function renderAllHomesTable() {
    const tbody = document.getElementById("allHomesTableBody");
    tbody.innerHTML = "";

    allHomes.forEach(home => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <strong>${SahaayaUI.escapeHtml(home.name)}</strong><br>
          <small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(home.area)}</small>
        </td>
        <td><code>${SahaayaUI.escapeHtml(home.registration_number)}</code></td>
        <td>${SahaayaUI.escapeHtml(home.contact_person)}</td>
        <td>${home.resident_count ? `${SahaayaUI.escapeHtml(home.resident_count)} capacity` : "Not provided"}</td>
        <td>${SahaayaUI.getStatusBadge(home.verification_status)}</td>
        <td>
          <span style="font-size: 12px; color: var(--portal-muted);">
            ${home.verification_status === "verified" ? "Active & Verified" : home.verification_status === "documents_required" ? "Documents requested" : home.verification_status === "rejected" ? "Not approved" : "Application pending — review in onboarding queue"}
          </span>
        </td>
      `;
      tbody.appendChild(tr);
    });


  }

  // Initial Load
  try { await loadData(); } catch(error) { SahaayaUI.showToast(error.message || "Could not load platform data. Refresh to retry.", "error"); }
});
