/**
 * SAHAAYA — Old Age Home Portal Controller
 */

document.addEventListener("DOMContentLoaded", async () => {
  // 1. Authenticate Guard
  const session = await SahaayaAuth.checkAuthGuard("home");
  if (!session) return;

  // DOM References
  const homeAvatar = document.getElementById("homeAvatar");
  const homeCoordinatorName = document.getElementById("homeCoordinatorName");
  const homeNameTag = document.getElementById("homeNameTag");
  const homeWelcomeTitle = document.getElementById("homeWelcomeTitle");
  const logoutBtn = document.getElementById("logoutBtn");
  const verificationNoticeArea = document.getElementById("verificationNoticeArea");

  logoutBtn.addEventListener("click", () => SahaayaAuth.logout());

  // State
  let currentHome = null;
  let homeOpportunities = [];
  let homeApplications = [];
  let allUsers = [];
  let activeChatPoll = null;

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
    allUsers = await SahaayaDB.getUsers();

    currentHome = await SahaayaDB.getHomeByUserId(session.id);
    if (!currentHome) throw new Error("No care home is linked to this account. Contact Sahaaya support.");
    currentHome.contact_person = allUsers.find(u=>u.id===session.id)?.name || session.name;
    session.name = currentHome.contact_person;

    // Populate Topbar & Greetings
    homeAvatar.textContent = currentHome.name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase();
    homeCoordinatorName.textContent = session.name;
    homeNameTag.textContent = `${currentHome.name} · ${currentHome.area}`;
    homeWelcomeTitle.textContent = `${currentHome.name} 🏡`;

    // Evidence submission/review comes before the verification status banner.
    renderVerificationEvidence();
    renderVerificationBanner();

    // Fetch requirements & applications for this home
    const allOpps = await SahaayaDB.getOpportunities({home_id:currentHome.id});
    homeOpportunities = allOpps.filter(o => o.home_id === currentHome.id);

    const allApps = await SahaayaDB.getApplications();
    const homeOppIds = new Set(homeOpportunities.map(o => o.id));
    homeApplications = allApps.filter(a => homeOppIds.has(a.opportunity_id));

    renderKPIs();
    renderApplications();
    renderRequirements();
    renderAttendanceRoster();
    renderProfileForm();
  }

  // 3. Render Verification Banner
  function renderVerificationBanner() {
    if (currentHome.verification_status === SAHAAYA_CONFIG.HOME_STATUS.PENDING) {
      verificationNoticeArea.innerHTML = `
        <div class="portal-notice notice-warning">
          <div class="notice-content">
            <span class="notice-icon">⏳</span>
            <div>
              <strong>Home Verification In Progress:</strong>
              Your home application has been received. A Sahaaya administrator will review the basic details first. If accepted, you will be asked to upload verification documents.
            </div>
          </div>
          <span class="badge badge-warning">Verification Pending</span>
        </div>
      `;
    } else if (currentHome.verification_status === SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED) {
      verificationNoticeArea.innerHTML = `<div class="portal-notice notice-warning"><div class="notice-content"><span class="notice-icon">📄</span><div><strong>Initial application accepted:</strong> Please submit the required documents. Your home will be listed as an approved Sahaaya partner only after the administrator verifies them.</div></div><span class="badge badge-warning">Documents Required</span></div>`;
    } else if (currentHome.verification_status === SAHAAYA_CONFIG.HOME_STATUS.REJECTED) {
      verificationNoticeArea.innerHTML = `<div class="portal-notice notice-warning"><div class="notice-content"><span class="notice-icon">!</span><div><strong>Home application not approved:</strong> Your registration or submitted documents were not approved by the Sahaaya administrator.</div></div><span class="badge badge-warning">Not Approved</span></div>`;
    } else if (currentHome.verification_status === SAHAAYA_CONFIG.HOME_STATUS.VERIFIED) {
      verificationNoticeArea.innerHTML = `
        <div class="portal-notice notice-success">
          <div class="notice-content">
            <span class="notice-icon">✓</span>
            <div>
              <strong>Verified Partner Home:</strong>
              Registered partner${currentHome.registration_number ? ` · Registration ID: ${SahaayaUI.escapeHtml(currentHome.registration_number)}` : ""}. Your volunteer requirements are actively recommended to verified volunteers.
            </div>
          </div>
          <span class="badge badge-success">✓ Verified Partner</span>
        </div>
      `;
    }
  }

  // Evidence submission is the first step in partner verification.
  // Pending/rejected homes can upload documents; verified homes no longer see an upload form.
  function renderVerificationEvidence() {
    if (!verificationNoticeArea || !currentHome) return;
    document.getElementById("homeEvidencePanel")?.remove();
    if (currentHome.verification_status !== SAHAAYA_CONFIG.HOME_STATUS.DOCUMENTS_REQUIRED) return;
    const existing = Array.isArray(currentHome.verification_documents) ? currentHome.verification_documents : [];
    const panel = document.createElement("section");
    panel.id = "homeEvidencePanel";
    panel.className = "portal-card home-evidence-panel";
    panel.innerHTML = `
      <div class="portal-card-body">
        <span class="admin-review-kicker">STEP 1 · TRUST & SAFETY</span>
        <h3>Your application is accepted — submit verification documents</h3>
        <p>The Sahaaya team has accepted your initial home application. Upload the required documents below for final verification and approval.</p>
        <div class="home-evidence-list">${existing.map(doc => `<div class="home-evidence-item"><strong>${SahaayaUI.escapeHtml(doc.label || doc.file_name || "Verification document")}</strong><span>Uploaded · ${doc.uploaded_at ? new Date(doc.uploaded_at).toLocaleDateString() : "Date unavailable"}</span></div>`).join("") || "<p>No documents uploaded yet. Please submit legal registration proof, address proof and your resident safety policy.</p>"}</div>
        <form id="homeEvidenceForm" class="home-evidence-form">
          <label>Document type<select name="kind" required><option value="">Choose evidence</option><option value="legal_registration">Legal registration / trust / society certificate</option><option value="address_proof">Address proof for the residence</option><option value="safety_policy">Resident safety / safeguarding policy</option><option value="care_operations">Care operations / facility evidence</option><option value="coordinator_authority">Coordinator authorization</option></select></label>
          <label>Upload document (PDF, JPG or PNG; max 10 MB)<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required></label>
          <button class="btn-primary btn-sm" type="submit">Upload evidence securely</button><p class="home-evidence-status" role="status" aria-live="polite"></p>
        </form>
      </div>`;
    verificationNoticeArea.parentNode.insertBefore(panel, verificationNoticeArea);
    const form = panel.querySelector("#homeEvidenceForm");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const file = form.elements.file.files[0], kind = form.elements.kind.value, status = form.querySelector(".home-evidence-status");
      if (!file || !kind) return;
      if (file.size > 10 * 1024 * 1024) { status.textContent = "File exceeds the 10 MB limit."; return; }
      if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) { status.textContent = "Use a PDF, JPG or PNG file."; return; }
      const sb = window._supabaseClient;
      if (!sb) { status.textContent = "Secure upload is unavailable. Please try again later."; return; }
      const button = form.querySelector("button"); button.disabled = true; status.textContent = "Uploading privately…";
      try {
        const ext = file.name.split(".").pop().toLowerCase();
        const path = session.id + "/" + crypto.randomUUID() + "." + ext;
        const { error } = await sb.storage.from("home-verification").upload(path, file, { upsert: false, contentType: file.type });
        if (error) throw error;
        const labels = { legal_registration: "Legal registration proof", address_proof: "Residence address proof", safety_policy: "Resident safety policy", care_operations: "Care operations evidence", coordinator_authority: "Coordinator authorization" };
        const docs = [...existing, { kind, label: labels[kind], path, uploaded_at: new Date().toISOString(), file_name: file.name, content_type: file.type }];
        await SahaayaDB.updateHomeVerificationDocuments(currentHome.id, docs);
        currentHome.verification_documents = docs; status.textContent = "Evidence uploaded securely. It is now available for admin review."; renderVerificationEvidence();
      } catch (error) { status.textContent = error.message || "Upload failed. Please try again."; button.disabled = false; }
    });
  }

  // 4. Render KPIs
  function renderKPIs() {
    const pendingReviews = homeApplications.filter(a => a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.APPLIED).length;
    const approvedVolunteers = homeApplications.filter(a => a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.APPROVED || a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.ATTENDED).length;

    document.getElementById("kpiActiveRequirements").textContent = homeOpportunities.filter(o=>o.status === "open" && SahaayaDB.isUpcoming(o)).length;
    document.getElementById("kpiPendingReviews").textContent = pendingReviews;
    document.getElementById("kpiApprovedVolunteers").textContent = approvedVolunteers;
    document.getElementById("kpiResidentCount").textContent = currentHome.resident_count ?? "—";

    document.getElementById("countPendingReview").textContent = pendingReviews;
    document.getElementById("countRequirements").textContent = homeOpportunities.length;
  }

  // 5. Render Applications to Review
  function renderApplications() {
    const container = document.getElementById("applicationsContainer");
    container.innerHTML = "";

    const pendingApps = homeApplications.filter(a => a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.APPLIED);

    if (pendingApps.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">💌</div>
          <h4>No pending applications to review</h4>
          <p>You have reviewed all incoming applications. When volunteers discover your requirements and apply, their profiles will appear here for your approval.</p>
        </div>
      `;
      return;
    }

    const grid = document.createElement("div");
    grid.className = "portal-grid";

    pendingApps.forEach(app => {
      const opp = homeOpportunities.find(o => o.id === app.opportunity_id);
      const volunteer = allUsers.find(u => u.id === app.volunteer_id) || { name: "Volunteer Applicant", email: "", phone: "" };

      const card = document.createElement("div");
      card.className = "portal-card";
      card.innerHTML = `
        <div class="portal-card-header">
          <span class="badge badge-warning">Under Review</span>
        </div>
        <div class="portal-card-body">
          <div style="font-size: 11px; font-weight: 700; color: var(--portal-muted); margin-bottom: 6px;">
            ACTIVITY: ${SahaayaUI.escapeHtml(opp?.title || "Volunteer Requirement")}
          </div>
          <h3 style="margin-bottom: 4px;">${SahaayaUI.escapeHtml(volunteer.name)}</h3>
          <div style="font-size: 12px; color: var(--portal-muted); margin-bottom: 14px;">
            📞 ${SahaayaUI.escapeHtml(volunteer.phone || "Phone on file")} · ✉ ${SahaayaUI.escapeHtml(volunteer.email)}
          </div>

          <div style="background: #f7faf7; border-radius: 12px; padding: 14px; margin-bottom: 14px;">
            <strong style="display: block; font-size: 12px; color: var(--portal-deep); margin-bottom: 6px;">
              Volunteer's Application Message:
            </strong>
            <p style="margin: 0; font-size: 13px; font-style: italic; color: #2e443f;">
              "${SahaayaUI.escapeHtml(app.volunteer_note ? app.volunteer_note : "No message provided by the volunteer.")}"
            </p>
          </div>

        </div>
        <div class="portal-card-footer">
          <button class="btn-secondary btn-sm open-app-chat-btn" data-app-id="${SahaayaUI.escapeHtml(app.id)}">Chat</button>
          <button class="btn-danger btn-sm decline-btn" data-app-id="${SahaayaUI.escapeHtml(app.id)}">
            Decline
          </button>
          <button class="btn-primary btn-sm approve-btn" data-app-id="${SahaayaUI.escapeHtml(app.id)}" data-volunteer="${SahaayaUI.escapeHtml(volunteer.name)}">
            Approve Volunteer ✓
          </button>
        </div>
      `;

      grid.appendChild(card);
    });

    container.appendChild(grid);

    // Event listeners
    grid.querySelectorAll(".approve-btn").forEach(btn => {
      btn.addEventListener("click", () => openApproveModal(btn.dataset.appId, btn.dataset.volunteer));
    });

    grid.querySelectorAll(".decline-btn").forEach(btn => {
      btn.addEventListener("click", () => openDeclineModal(btn.dataset.appId));
    });
    grid.querySelectorAll(".open-app-chat-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const app = homeApplications.find(row => row.id === btn.dataset.appId);
        if (app) openApplicationChatModal(app);
      });
    });
  }

  // Approve Modal
  function openApproveModal(appId, volunteerName) {
    SahaayaUI.openModal({
      title: `Approve ${volunteerName}`,
      subtitle: "The activity will be automatically added to the volunteer's schedule.",
      bodyHtml: `
        <div class="form-group">
          <label>Welcome Note / Instructions for the volunteer (Optional):</label>
          <textarea id="approveNoteInput" rows="3" placeholder="e.g. Welcome! Please report to Reception Desk at 10:45 AM. Looking forward to having you."></textarea>
        </div>
      `,
      footerHtml: `
        <button class="btn-secondary" id="approveCancel">Cancel</button>
        <button class="btn-primary" id="approveConfirm">Confirm Approval ✓</button>
      `
    });

    document.getElementById("approveCancel")?.addEventListener("click", SahaayaUI.closeModal);
    document.getElementById("approveConfirm")?.addEventListener("click", async () => {
      const note = document.getElementById("approveNoteInput").value.trim();
      await SahaayaDB.updateApplicationStatus(appId, SAHAAYA_CONFIG.APPLICATION_STATUS.APPROVED, note || "Application approved! See you soon.");
      SahaayaUI.closeModal();
      SahaayaUI.showToast(`Approved ${volunteerName}! Added to their schedule.`, "success");
      await loadData();
    });
  }

  // Decline Modal
  function openDeclineModal(appId) {
    SahaayaUI.openModal({
      title: "Decline Volunteer Application",
      subtitle: "Provide a gentle note explaining why this specific requirement is not suitable at this time.",
      bodyHtml: `
        <div class="form-group">
          <label>Reason for declining:</label>
          <select id="declineReasonSelect">
            <option value="Spots for this session are currently full.">Spots for this session are currently full.</option>
            <option value="Activity requires specialized medical or language training.">Activity requires specialized training.</option>
            <option value="Schedule rescheduled or postponed by home.">Schedule postponed by the home.</option>
          </select>
        </div>
      `,
      footerHtml: `
        <button class="btn-secondary" id="declineCancel">Cancel</button>
        <button class="btn-danger" id="declineConfirm">Confirm Decline</button>
      `
    });

    document.getElementById("declineCancel")?.addEventListener("click", SahaayaUI.closeModal);
    document.getElementById("declineConfirm")?.addEventListener("click", async () => {
      const reason = document.getElementById("declineReasonSelect").value;
      await SahaayaDB.updateApplicationStatus(appId, SAHAAYA_CONFIG.APPLICATION_STATUS.REJECTED, reason);
      SahaayaUI.closeModal();
      SahaayaUI.showToast("Application updated.", "info");
      await loadData();
    });
  }

  // 6. Render Requirements & Activities
  function renderRequirements() {
    const grid = document.getElementById("homeRequirementsGrid");
    grid.innerHTML = "";

    if (homeOpportunities.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-state-icon">📌</div>
          <h4>No volunteer requirements posted yet</h4>
          <p>As an Old Age Home, you define what assistance your residents need. Click the button above to publish your first requirement.</p>
        </div>
      `;
      return;
    }

    homeOpportunities.forEach(opp => {
      const card = document.createElement("div");
      card.className = "portal-card";

      const spotsLeft = Math.max(0, (opp.spots_needed || 1) - (opp.spots_filled || 0));

      card.innerHTML = `
        <div class="portal-card-header">
          ${SahaayaUI.getCategoryBadge(opp.category)}
          ${SahaayaUI.getStatusBadge(opp.status)}
        </div>
        <div class="portal-card-body">
          <h3>${SahaayaUI.escapeHtml(opp.title)}</h3>
          <p>${SahaayaUI.escapeHtml(opp.description)}</p>

          <div style="background: #f8faf7; border-radius: 10px; padding: 12px; font-size: 12px; margin-bottom: 12px;">
            <div><strong>🗓 Date:</strong> ${SahaayaUI.escapeHtml(opp.date)}</div>
            <div><strong>⏰ Time:</strong> ${SahaayaUI.escapeHtml(opp.time_start)} – ${SahaayaUI.escapeHtml(opp.time_end)} (${SahaayaUI.escapeHtml(opp.duration_hours)} hrs)</div>
            <div><strong>👥 Volunteers Needed:</strong> ${SahaayaUI.escapeHtml(opp.spots_needed)} (${SahaayaUI.escapeHtml(opp.spots_filled || 0)} approved)</div>
          </div>

          <div style="font-size: 12px; color: var(--portal-muted);">
            <strong>Skills Requested:</strong> ${SahaayaUI.escapeHtml((opp.required_skills || []).join(", ") || "General empathy & patience")}
          </div>
        </div>
        <div class="portal-card-footer">
          <span style="font-size: 12px; font-weight: 700; color: ${spotsLeft === 0 ? '#991b1b' : 'var(--portal-primary)'};">
            ${spotsLeft === 0 ? "All spots filled" : `${spotsLeft} spots remaining`}
          </span>
          <button class="btn-secondary btn-sm feedback-list-btn" data-opp-id="${SahaayaUI.escapeHtml(opp.id)}">Feedback</button>
          <button class="btn-secondary btn-sm edit-opp-btn" data-opp-id="${SahaayaUI.escapeHtml(opp.id)}">Edit Need</button>
          <button class="btn-danger btn-sm delete-opp-btn" data-opp-id="${SahaayaUI.escapeHtml(opp.id)}" data-title="${SahaayaUI.escapeHtml(opp.title)}">Delete</button>
        </div>
      `;
      grid.appendChild(card);
    });

    grid.querySelectorAll(".delete-opp-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!window.confirm(`Delete "${btn.dataset.title}"? Its applications and schedule entries will also be removed. This cannot be undone.`)) return;
        btn.disabled = true;
        try {
          await SahaayaDB.deleteOpportunity(btn.dataset.oppId);
          SahaayaUI.showToast("Volunteer requirement deleted.", "success");
          await loadData();
        } catch (error) {
          btn.disabled = false;
          SahaayaUI.showToast(error.message || "Could not delete this requirement.", "error");
        }
      });
    });
    grid.querySelectorAll(".feedback-list-btn").forEach(btn=>btn.addEventListener("click", async()=>{
      try {
        const feedback=await SahaayaDB.getFeedbackForOpportunity(btn.dataset.oppId);
        const esc=SahaayaUI.escapeHtml;
        SahaayaUI.openModal({title:"Volunteer feedback",bodyHtml:feedback.length ? feedback.map(f=>`<article class="portal-card" style="margin-bottom:12px;padding:12px"><strong>${esc(f.rating)}/5</strong><p>${esc(f.comment)}</p><small>${esc(new Date(f.created_at).toLocaleDateString("en-IN"))}</small></article>`).join("") : "<p>No feedback has been submitted yet.</p>"});
      } catch(error){SahaayaUI.showToast(error.message,"error");}
    }));
    grid.querySelectorAll(".edit-opp-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const activity = homeOpportunities.find(a=>a.id===btn.dataset.oppId);
        if(activity) openRequirementModal(activity);
      });
    });
  }

  // 7. Create New Requirement Modal
  document.getElementById("openCreateRequirementModalBtn").addEventListener("click", () => openRequirementModal());
  function openRequirementModal(editing = null) {
    SahaayaUI.openModal({
      title: editing ? "Edit Volunteer Requirement" : "Define New Volunteer Requirement",
      subtitle: "The Old Age Home decides what help it needs. Sahaaya helps coordinate volunteers.",
      bodyHtml: `
        <form id="createRequirementForm">
          <div class="form-group">
            <label>Requirement Title</label>
            <input type="text" id="newReqTitle" required placeholder="e.g. Sunday Storytelling & Carrom Afternoon">
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Activity Category</label>
              <select id="newReqCategory" required>
                ${SAHAAYA_CONFIG.CATEGORIES.map(c => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join("")}
              </select>
            </div>
            <div class="form-group">
              <label>Availability Time Window</label>
              <select id="newReqSlot" required>
                ${SAHAAYA_CONFIG.WEEKDAY_SLOTS.map(s => `<option value="${s.id}">${s.label}</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="form-group">
            <label>Specific Resident Need & Description (Detailed instructions)</label>
            <textarea id="newReqDesc" rows="3" required placeholder="Describe what residents would enjoy, any precautions, and how volunteers can help..."></textarea>
            <span class="hint">Be specific so volunteers with the right temperament and interests apply.</span>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Date</label>
              <input type="date" id="newReqDate" required value="${new Date(Date.now() + 86400000 * 5).toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
              <label>Number of Volunteers Needed</label>
              <input type="number" id="newReqSpots" min="1" max="15" value="3" required>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Start Time</label>
              <input type="time" id="newReqStart" value="11:00" required>
            </div>
            <div class="form-group">
              <label>End Time</label>
              <input type="time" id="newReqEnd" value="13:00" required>
            </div>
          </div>

          <div class="form-group">
            <label>Requested Skills (Comma-separated)</label>
            <input type="text" id="newReqSkills" placeholder="e.g. Patience, Board games, Storytelling, Hindi/Kannada speaker">
          </div>
        </form>
      `,
      footerHtml: `
        <button class="btn-secondary" id="cancelReqBtn">Cancel</button>
        <button class="btn-primary" id="saveReqBtn">${editing ? "Save changes" : "Publish Volunteer Requirement →"}</button>
      `
    });

    if (editing) {
      const values={newReqTitle:editing.title,newReqCategory:editing.category,newReqSlot:editing.slot_id,
        newReqDesc:editing.description,newReqDate:editing.date,newReqSpots:editing.spots_needed,
        newReqStart:editing.time_start?.slice(0,5),newReqEnd:editing.time_end?.slice(0,5),newReqSkills:(editing.required_skills||[]).join(", ")};
      Object.entries(values).forEach(([id,value])=>{if(value != null) document.getElementById(id).value=value;});
    }
    document.getElementById("cancelReqBtn")?.addEventListener("click", SahaayaUI.closeModal);
    document.getElementById("saveReqBtn")?.addEventListener("click", async () => {
      const form = document.getElementById("createRequirementForm");
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const title = document.getElementById("newReqTitle").value.trim();
      const category = document.getElementById("newReqCategory").value;
      const slot_id = document.getElementById("newReqSlot").value;
      const description = document.getElementById("newReqDesc").value.trim();
      const date = document.getElementById("newReqDate").value;
      const spots_needed = parseInt(document.getElementById("newReqSpots").value, 10);
      const time_start = document.getElementById("newReqStart").value.trim();
      const time_end = document.getElementById("newReqEnd").value.trim();
      const skillsRaw = document.getElementById("newReqSkills").value;
      const required_skills = skillsRaw ? skillsRaw.split(",").map(s => s.trim()).filter(Boolean) : ["Patience", "Empathy"];

      const minutes = t => Number(t.slice(0,2))*60+Number(t.slice(3,5));
      const duration_hours = (minutes(time_end)-minutes(time_start))/60;
      if (!Number.isFinite(duration_hours) || duration_hours<=0) {
        SahaayaUI.showToast("End time must be after start time.","warning");return;
      }
      if (!SahaayaDB.isUpcoming({date,time_start:time_start+":00"}) && !editing) {
        SahaayaUI.showToast("Choose an upcoming date and time.","warning");return;
      }
      if (editing && spots_needed < (editing.spots_filled || 0)) {SahaayaUI.showToast("Capacity cannot be lower than approved volunteers.","warning");return;}
      if (currentHome.verification_status !== SAHAAYA_CONFIG.HOME_STATUS.VERIFIED) {
        SahaayaUI.showToast("Your home must be verified before requirements can be published to volunteers.", "warning");
        return;
      }
      const publishButton = document.getElementById("saveReqBtn");
      if (publishButton) { publishButton.disabled = true; publishButton.textContent = "Publishing…"; }
      try {
        const payload = {
          home_id: currentHome.id,
          title,
          category,
          slot_id,
          description,
          date,
          time_start,
          time_end,
          duration_hours:Number(duration_hours.toFixed(2)),
          spots_needed,
          required_skills
        };
        if(editing) await SahaayaDB.updateOpportunity(editing.id,payload);
        else await SahaayaDB.createOpportunity(payload);
        SahaayaUI.closeModal();
        SahaayaUI.showToast(editing ? "Requirement updated." : "Requirement published to the shared volunteer network.", "success");
        await loadData();
        switchTab("requirements");
      } catch (error) {
        if (publishButton) { publishButton.disabled = false; publishButton.textContent = "Publish Volunteer Requirement →"; }
        SahaayaUI.showToast(error.message || "Could not publish this requirement. Please try again.", "error");
      }
    });
  }

  // 8. Render Attendance & Hours Sheet
  function renderAttendanceRoster() {
    const tbody = document.getElementById("attendanceRosterBody");
    tbody.innerHTML = "";

    const approvedApps = homeApplications.filter(a => a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.APPROVED || a.status === SAHAAYA_CONFIG.APPLICATION_STATUS.ATTENDED);

    if (approvedApps.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 40px; color: var(--portal-muted);">
            No volunteers approved yet. Once you approve volunteer applications, they will appear on this attendance roster.
          </td>
        </tr>
      `;
      return;
    }

    approvedApps.forEach(app => {
      const opp = homeOpportunities.find(o => o.id === app.opportunity_id);
      const volunteer = allUsers.find(u => u.id === app.volunteer_id) || { name: "Volunteer", phone: "" };

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <strong>${SahaayaUI.escapeHtml(volunteer.name)}</strong><br>
          <small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(volunteer.phone)}</small>
        </td>
        <td>${SahaayaUI.escapeHtml(opp?.title || "Activity")}</td>
        <td>
          ${SahaayaUI.escapeHtml(opp?.date || "—")}<br>
          <small style="color: var(--portal-muted);">${SahaayaUI.escapeHtml(opp?.time_start)} – ${SahaayaUI.escapeHtml(opp?.time_end)}</small>
        </td>
        <td><strong>+${SahaayaUI.escapeHtml(opp?.duration_hours || 2.0)} hrs</strong></td>
        <td>${SahaayaUI.getStatusBadge(app.status)}</td>
        <td>
          <button class="btn-secondary btn-sm open-app-chat-btn" data-app-id="${SahaayaUI.escapeHtml(app.id)}">Chat</button>
          ${
            app.status === SAHAAYA_CONFIG.APPLICATION_STATUS.ATTENDED
              ? `<span style="color: var(--portal-primary); font-size: 12px; font-weight: 700;">✓ Hours Credited</span>`
              : `<button class="btn-primary btn-sm mark-present-btn" data-app-id="${SahaayaUI.escapeHtml(app.id)}" data-volunteer="${SahaayaUI.escapeHtml(volunteer.name)}" data-hours="${SahaayaUI.escapeHtml(opp?.duration_hours || 2.0)}">
                   Mark Present ✓
                 </button>`
          }
        </td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll(".open-app-chat-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const app = homeApplications.find(row => row.id === btn.dataset.appId);
        if (app) openApplicationChatModal(app);
      });
    });

    tbody.querySelectorAll(".mark-present-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const appId = btn.dataset.appId;
        const volName = btn.dataset.volunteer;
        const hours = btn.dataset.hours;

        btn.disabled = true;
        btn.textContent = "Saving…";
        try {
          await SahaayaDB.recordAttendance({ applicationId: appId, status: "present", markedByUserId: session.id });
          SahaayaUI.showToast(`Attendance verified! ${hours} hours credited to ${volName}.`, "success");
          await loadData();
        } catch (error) {
          btn.disabled = false;
          btn.textContent = "Mark Present ✓";
          SahaayaUI.showToast(error.message || "Could not save attendance. Please try again.", "error");
        }
      });
    });
  }

  // Application chat — shared thread for volunteer and home coordinator
  async function openApplicationChatModal(app) {
    if (activeChatPoll) clearInterval(activeChatPoll);
    SahaayaUI.openModal({
      title: "Chat with volunteer",
      subtitle: "Messages are saved to this application and remain available later.",
      bodyHtml: '<div class="chat-context" id="applicationChatContext"></div><div class="chat-container"><div class="chat-messages" id="applicationChatMessages" aria-live="polite"><p class="chat-empty">Loading conversation…</p></div></div>',
      footerHtml: '<div class="chat-input-bar"><textarea id="applicationChatInput" rows="2" maxlength="4000" placeholder="Write a message…" aria-label="Your message"></textarea><button class="btn-primary" id="applicationChatSend" disabled>Loading…</button></div>'
    });

    const context = document.getElementById("applicationChatContext");
    const addContext = (label, value) => {
      if (!value) return;
      const item = document.createElement("div");
      item.className = "chat-context-item";
      const heading = document.createElement("strong");
      heading.textContent = label;
      const body = document.createElement("p");
      body.textContent = value;
      item.append(heading, body);
      context.appendChild(item);
    };
    addContext("Volunteer’s original application message", app.volunteer_note);
    addContext("Your earlier coordinator note", app.coordinator_note);

    const list = document.getElementById("applicationChatMessages");
    const renderMessages = messages => {
      list.replaceChildren();
      if (!messages.length) {
        const empty = document.createElement("p");
        empty.className = "chat-empty";
        empty.textContent = "No chat messages yet. Send a message to start the conversation.";
        list.appendChild(empty);
      }
      messages.forEach(message => {
        const bubble = document.createElement("div");
        bubble.className = "chat-bubble " + (message.sender_id === session.id ? "chat-msg-outgoing" : "chat-msg-incoming");
        const meta = document.createElement("small");
        meta.className = "chat-message-meta";
        meta.textContent = (message.sender_id === session.id ? "You" : "Volunteer") + " · " + new Date(message.created_at).toLocaleString();
        const body = document.createElement("p");
        body.textContent = message.message;
        bubble.append(meta, body);
        list.appendChild(bubble);
      });
      list.scrollTop = list.scrollHeight;
    };

    const refresh = async (showError = false) => {
      try {
        const messages = await SahaayaDB.getApplicationMessages(app.id);
        if (document.getElementById("applicationChatMessages") === list) renderMessages(messages);
      } catch (error) {
        if (showError) SahaayaUI.showToast(error.message || "Could not load chat.", "error");
      }
    };
    // Capture the controls before the network request and prevent clicks until
    // the initial fetch and send handler are ready. A reopened modal is distinct.
    const input = document.getElementById("applicationChatInput");
    const send = document.getElementById("applicationChatSend");
    await refresh(true);
    if (document.getElementById("applicationChatMessages") !== list ||
        !document.getElementById("sahaayaSharedModal")?.classList.contains("open")) return;
    const sendMessage = async () => {
      const message = input.value.trim();
      if (!message || send.disabled) return;
      send.disabled = true;
      send.textContent = "Sending…";
      try {
        await SahaayaDB.sendApplicationMessage({
          applicationId: app.id,
          senderId: session.id,
          senderRole: "home",
          message
        });
        input.value = "";
        await refresh(true);
      } catch (error) {
        SahaayaUI.showToast(error.message || "Could not send message.", "error");
      } finally {
        send.disabled = false;
        send.textContent = "Send";
      }
    };
    send.addEventListener("click", sendMessage);
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    });

    send.disabled = false;
    send.textContent = "Send";
    activeChatPoll = setInterval(() => {
      const modal = document.getElementById("sahaayaSharedModal");
      if (!modal || !modal.classList.contains("open") || !document.getElementById("applicationChatMessages")) {
        clearInterval(activeChatPoll);
        activeChatPoll = null;
        return;
      }
      refresh(false);
    }, 3500);
  }

  // 9. Profile Form
  function renderProfileForm() {
    document.getElementById("profHomeName").value = currentHome.name;
    document.getElementById("profRegNo").value = currentHome.registration_number;
    document.getElementById("profResidentCount").value = currentHome.resident_count ?? currentHome.resident_capacity ?? "";
    document.getElementById("profContactPerson").value = currentHome.contact_person;
    document.getElementById("profArea").value = currentHome.area;
    document.getElementById("profAddress").value = currentHome.address;
    document.getElementById("profDescription").value = currentHome.description || "";

    const badgePlaceholder = document.getElementById("verificationBadgePlaceholder");
    badgePlaceholder.innerHTML = SahaayaUI.getStatusBadge(currentHome.verification_status);

    document.getElementById("homeProfileForm").onsubmit = async e => {
      e.preventDefault();
      currentHome.name = document.getElementById("profHomeName").value.trim();
      currentHome.resident_count = parseInt(document.getElementById("profResidentCount").value, 10);
      currentHome.contact_person = document.getElementById("profContactPerson").value.trim();
      currentHome.area = document.getElementById("profArea").value.trim();
      currentHome.address = document.getElementById("profAddress").value.trim();
      currentHome.description = document.getElementById("profDescription").value.trim();

      try {
        currentHome = await SahaayaDB.updateHomeProfile(currentHome.id, currentHome);
        SahaayaUI.showToast("Home profile details updated successfully.", "success");
        await loadData();
      } catch (error) {
        SahaayaUI.showToast(error.message || "Could not update home profile.", "error");
      }
    };
  }

  // Initial Load
  try { await loadData(); } catch(error) { SahaayaUI.showToast(error.message || "Could not load your portal. Refresh to retry.", "error"); }
});
