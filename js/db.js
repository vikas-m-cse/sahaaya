/** SAHAAYA — Supabase-backed repository. No simulated users, writes or data. */
const SahaayaDB = (() => {
  function client() {
    if (!window._supabaseClient) throw new Error("Sahaaya is not connected. Please reload and try again.");
    return window._supabaseClient;
  }
  // Activities are scheduled in India; compare using explicit local timezone.
  function isUpcoming(a, now = new Date()) {
    if (!a?.date || !a?.time_start) return false;
    const parts = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata", year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(now);
    const p = Object.fromEntries(parts.map(x=>[x.type,x.value]));
    return a.date+"T"+(String(a.time_start).length===5 ? a.time_start+":00" : String(a.time_start).slice(0,8)) >= p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute+":"+p.second;
  }
  return {
    isUpcoming,
    getUsers: async () => {
      const { data, error } = await client().from("profiles")
        .select("id, full_name, email, phone, role, created_at");
      if (error) throw new Error("Could not load profiles: " + error.message);
      return (data || []).map(profile => ({
        id: profile.id, name: profile.full_name || "Sahaaya user",
        email: profile.email || "", phone: profile.phone || "", role: profile.role,
        created_at: profile.created_at,
        avatar_initials: (profile.full_name || "SU").split(/\s+/).map(part => part[0]).join("").slice(0,2).toUpperCase()
      }));
    },

    getUserById: async (id) => {
      const users = await SahaayaDB.getUsers();
      return users.find(u => u.id === id) || null;
    },

    getVolunteerProfileByUserId: async (userId) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(userId)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("volunteers")
        .select("id, profile_id, interests, availability, preferred_activity_types, preferred_area, bio")
        .eq("profile_id", userId).maybeSingle();
      if (error) throw new Error("Could not load volunteer profile: " + error.message);
      if (!data) return null;
      const { data: attendance, error: attendanceError } = await sb.from("attendance").select("hours, status").eq("volunteer_id", data.id).eq("status", "present");
      if (attendanceError) throw new Error("Could not load credited volunteer hours: " + attendanceError.message);
      const { data: details, error: detailsError } = await sb.from("volunteer_private_details").select("emergency_contact").eq("profile_id", userId).maybeSingle();
      if (detailsError) throw new Error("Could not load private profile details: " + detailsError.message);
      const records = attendance || [];
      return {
        id: data.id, user_id: data.profile_id,
        interests: data.interests || [], availability: data.availability || [],
        preferred_activity_types: data.preferred_activity_types || [], preferred_area: data.preferred_area || "",
        bio: data.bio || "", emergency_contact: details?.emergency_contact || "",
        total_hours: records.reduce((sum, row) => sum + Number(row.hours || 0), 0), completed_count: records.length
      };
    },

    updateVolunteerProfile: async (userId, updateData) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(userId)))) throw new Error("Invalid record identifier.");
      // Personal identity fields live in profiles; volunteering preferences
      // live in volunteers. Update both records from this profile form.
      if (updateData.full_name !== undefined || updateData.phone !== undefined) {
        const profileUpdate = {};
        if (updateData.full_name !== undefined) profileUpdate.full_name = updateData.full_name;
        if (updateData.phone !== undefined) profileUpdate.phone = updateData.phone;
        const { error: identityError } = await sb.from("profiles")
          .update(profileUpdate)
          .eq("id", userId);
        if (identityError) throw new Error("Could not update your name/contact details: " + identityError.message);
      }

      const payload = { profile_id:userId };
      for (const key of ["bio","interests","availability","preferred_activity_types","preferred_area"]) {
        if (updateData[key] !== undefined) payload[key] = updateData[key];
      }
      if (updateData.interests !== undefined && updateData.preferred_activity_types === undefined)
        payload.preferred_activity_types = updateData.interests;
      const { error } = await sb.from("volunteers").upsert(payload,{onConflict:"profile_id"});
      if (error) throw new Error("Could not save volunteer profile: "+error.message);
      if (updateData.emergency_contact !== undefined) {
        const { error: detailsError } = await sb.from("volunteer_private_details").upsert({profile_id:userId,emergency_contact:updateData.emergency_contact},{onConflict:"profile_id"});
        if (detailsError) throw new Error("Could not save emergency contact: "+detailsError.message);
      }
      return SahaayaDB.getVolunteerProfileByUserId(userId);
    },

    getHomes: async (filter = {}) => {
      const sb = client();
      const { data, error } = await sb
        .from("old_age_homes")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw new Error("Could not load registered homes from Supabase: " + error.message);

      const profileIds = [...new Set((data || []).map(home => home.profile_id).filter(Boolean))];
      let profileMap = {};
      if (profileIds.length) {
        const { data: profiles, error: profileError } = await sb
          .from("profiles")
          .select("id, full_name")
          .in("id", profileIds);
        if (profileError) console.warn("Could not load home coordinator names:", profileError.message);
        (profiles || []).forEach(profile => { profileMap[profile.id] = profile.full_name; });
      }

      let homes = (data || []).map(home => ({
        ...home,
        user_id: home.profile_id,
        area: home.city || "",
        contact_person: profileMap[home.profile_id] || "Home coordinator",
        resident_count: home.resident_capacity ?? home.resident_count ?? null,
        verification_documents: home.verification_documents || [],
        verification_checks: home.verification_checks || {},
        trust_score: home.trust_score ?? null,
        registration_number: home.registration_number || "",
        verification_notes: home.verification_notes || ""
      }));
      if (filter.verification_status) {
        homes = homes.filter(home => home.verification_status === filter.verification_status);
      }
      return homes;
    },

    getHomeById: async (id) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(id)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("old_age_homes").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error("Could not load home: " + error.message);
      return data ? { ...data, user_id: data.profile_id, area: data.city || "", resident_count: data.resident_capacity ?? data.resident_count ?? null, verification_documents: data.verification_documents || [], verification_checks: data.verification_checks || {}, trust_score: data.trust_score ?? 0 } : null;
    },

    getHomeByUserId: async (userId) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(userId)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("old_age_homes").select("*").eq("profile_id", userId).maybeSingle();
      if (error) throw new Error("Could not load your home: " + error.message);
      return data ? { ...data, user_id: data.profile_id, area: data.city || "", resident_count: data.resident_capacity ?? data.resident_count ?? null, verification_documents: data.verification_documents || [], verification_checks: data.verification_checks || {}, trust_score: data.trust_score ?? 0 } : null;
    },

    updateHomeProfile: async (homeId, profile) => {
      const sb = client();
      const { data, error } = await sb.from("old_age_homes").update({
        name: profile.name,
        address: profile.address,
        city: profile.area,
        description: profile.description,
        resident_capacity: Number(profile.resident_count) || null
      }).eq("id", homeId).select("*").single();
      if (error) throw new Error("Could not update home profile: " + error.message);
      if (profile.contact_person) {
        const { error: profileError } = await sb.from("profiles").update({ full_name: profile.contact_person }).eq("id", data.profile_id);
        if (profileError) throw new Error("Home saved, but coordinator name could not be updated: " + profileError.message);
      }
      return { ...data, user_id: data.profile_id, area: data.city || "", resident_count: data.resident_capacity ?? null };
    },

    updateHomeVerificationReview: async (homeId, checks, score) => {
      const sb = client();
      const { data, error } = await sb.from("old_age_homes")
        .update({ verification_checks: checks, trust_score: score })
        .eq("id", homeId).select("*").single();
      if (error) throw new Error("Could not save trust review: " + error.message);
      return data;
    },

    updateHomeVerificationDocuments: async (homeId, documents) => {
      const sb = client();
      const { data, error } = await sb.from("old_age_homes")
        .update({ verification_documents: documents })
        .eq("id", homeId).select("*").single();
      if (error) throw new Error("Could not save verification documents: " + error.message);
      return data;
    },

    updateHomeStatus: async (homeId, status, notes = "") => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(homeId)))) throw new Error("Invalid record identifier.");
      if (status === SAHAAYA_CONFIG.HOME_STATUS.VERIFIED) {
        const { data: review, error: reviewError } = await sb.from("old_age_homes").select("verification_documents").eq("id", homeId).single();
        if (reviewError) throw new Error("Could not validate submitted documents: " + reviewError.message);
        const docs = review.verification_documents || [];
        const missing = ["legal_registration", "address_proof", "safety_policy"].filter(kind => !docs.some(doc => doc.kind === kind));
        if (missing.length) throw new Error("Final approval requires these documents: " + missing.join(", ") + ".");
      }
      const update = { verification_status: status };
      const { data, error } = await sb
        .from("old_age_homes")
        .update(update)
        .eq("id", homeId)
        .select("*")
        .single();
      if (error) throw new Error("Could not update home verification: " + error.message);
      return data;
    },

    getOpportunities: async (filters = {}) => {
      const sb = client();
      let query = sb.from("activities")
        .select("*, old_age_homes(id, name, address, city, verification_status)")
        .order("created_at", { ascending: false });
      if (filters.home_id) query = query.eq("home_id", filters.home_id);
      if (filters.status) query = query.eq("status", filters.status);
      if (filters.category && filters.category !== "all") query = query.eq("activity_type", filters.category);
      const { data, error } = await query;
      if (error) throw new Error("Could not load shared activities: " + error.message);
      const activities = data || [];
      const activityIds = activities.map(item => item.id);
      let counts = {};
      if (activityIds.length) {
        const { data: apps, error: appError } = await sb.from("applications")
          .select("activity_id, status").in("activity_id", activityIds)
          .in("status", ["applied", "approved", "attended"]);
        if (appError) console.warn("Could not load activity application counts:", appError.message);
        (apps || []).forEach(app => { counts[app.activity_id] = (counts[app.activity_id] || 0) + (app.status === "approved" || app.status === "attended" ? 1 : 0); });
      }
      if (filters.publicAvailability) {
        const catalog = await SahaayaDB.getPublicCatalog();
        const published = new Map(catalog.opportunities.map(a=>[a.id,a]));
        for (const item of activities) if (published.has(item.id)) counts[item.id] = published.get(item.id).spots_filled;
        return activities.filter(a=>published.has(a.id) && isUpcoming({date:a.date,time_start:a.start_time}))
          .map(item => ({...item, category:item.activity_type,time_start:item.start_time,time_end:item.end_time,
            duration_hours:Number(item.duration_hours || 0),spots_needed:item.volunteers_required,
            spots_filled:counts[item.id] || 0, required_skills:item.required_skills || [],
            home:item.old_age_homes ? {id:item.old_age_homes.id,name:item.old_age_homes.name,address:item.old_age_homes.address,area:item.old_age_homes.city} : null}));
      }
      return activities.map(item => ({
        ...item,
        home_id: item.home_id,
        category: item.activity_type,
        slot_id: item.slot_id || "",
        date: item.date,
        time_start: item.start_time,
        time_end: item.end_time,
        duration_hours: Number(item.duration_hours || 2),
        spots_needed: item.volunteers_required,
        spots_filled: counts[item.id] || 0,
        required_skills: item.required_skills || [],
        home: item.old_age_homes ? {
          id: item.old_age_homes.id, name: item.old_age_homes.name,
          address: item.old_age_homes.address, area: item.old_age_homes.city
        } : null
      }));
    },

    getOpportunityById: async (id) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(id)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("activities").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error("Could not load activity: " + error.message);
      return data ? { ...data, category: data.activity_type, time_start: data.start_time, time_end: data.end_time, spots_needed: data.volunteers_required, duration_hours: Number(data.duration_hours || 2), required_skills: data.required_skills || [] } : null;
    },

    createOpportunity: async (oppData) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(oppData.home_id)))) throw new Error("Invalid record identifier.");
      const payload = {
        home_id: oppData.home_id,
        title: oppData.title,
        description: oppData.description,
        activity_type: oppData.category,
        date: oppData.date,
        start_time: oppData.time_start,
        end_time: oppData.time_end,
        volunteers_required: Number(oppData.spots_needed) || 1,
        slot_id: oppData.slot_id || null,
        duration_hours: Number(oppData.duration_hours) || 2,
        required_skills: oppData.required_skills || [],
        status: "open"
      };
      const { data, error } = await sb.from("activities").insert(payload).select("*").single();
      if (error) {
        if (error.code === "42501") throw new Error("This home is not yet verified or is not permitted to publish activities. A platform admin must verify it first.");
        throw new Error("Could not publish requirement to the shared database: " + error.message);
      }
      return { ...data, category: data.activity_type, time_start: data.start_time, time_end: data.end_time, spots_needed: data.volunteers_required, duration_hours: Number(data.duration_hours || 2), required_skills: data.required_skills || [], spots_filled: 0 };
    },

    updateOpportunity: async (id, data) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(id)))) throw new Error("Invalid record identifier.");
      const payload = {};
      if (data.title !== undefined) payload.title = data.title;
      if (data.description !== undefined) payload.description = data.description;
      if (data.category !== undefined) payload.activity_type = data.category;
      if (data.date !== undefined) payload.date = data.date;
      if (data.time_start !== undefined) payload.start_time = data.time_start;
      if (data.time_end !== undefined) payload.end_time = data.time_end;
      if (data.spots_needed !== undefined) payload.volunteers_required = data.spots_needed;
      if (data.status !== undefined) payload.status = data.status;
      for (const key of ["slot_id","duration_hours","required_skills"]) if(data[key]!==undefined) payload[key]=data[key];
      const { data: row, error } = await sb.from("activities").update(payload).eq("id", id).select("*").single();
      if (error) throw new Error("Could not update activity: " + error.message);
      return { ...row, category: row.activity_type, time_start: row.start_time, time_end: row.end_time, spots_needed: row.volunteers_required };
    },

    deleteOpportunity: async (opportunityId) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(opportunityId)))) throw new Error("Invalid record identifier.");
      const { error } = await sb.from("activities").delete().eq("id", opportunityId);
      if (error) throw new Error("Could not delete requirement: " + error.message);
      return true;
    },

    getApplications: async (filter = {}) => {
      const sb = client();
      let volunteerRecordId = null;
      if (filter.volunteer_id) {
        const { data: volunteer, error: volunteerError } = await sb.from("volunteers")
          .select("id, profile_id").eq("profile_id", filter.volunteer_id).maybeSingle();
        if (volunteerError) throw new Error("Could not resolve volunteer account: " + volunteerError.message);
        volunteerRecordId = volunteer?.id || null;
        if (!volunteerRecordId) return [];
      }
      let query = sb.from("applications").select("*").order("applied_at", { ascending: false });
      if (volunteerRecordId) query = query.eq("volunteer_id", volunteerRecordId);
      if (filter.opportunity_id) query = query.eq("activity_id", filter.opportunity_id);
      if (filter.status) query = query.eq("status", filter.status);
      const { data, error } = await query;
      if (error) throw new Error("Could not load applications: " + error.message);
      const rows = data || [];
      const volunteerIds = [...new Set(rows.map(row => row.volunteer_id))];
      let volunteerMap = {};
      if (volunteerIds.length) {
        const { data: volunteers, error: vError } = await sb.from("volunteers").select("id, profile_id").in("id", volunteerIds);
        if (vError) console.warn("Could not resolve application volunteers:", vError.message);
        const profileIds = (volunteers || []).map(v => v.profile_id);
        const { data: profiles } = profileIds.length ? await sb.from("profiles").select("id, full_name, phone").in("id", profileIds) : { data: [] };
        const pMap = Object.fromEntries((profiles || []).map(p => [p.id, p]));
        (volunteers || []).forEach(v => { volunteerMap[v.id] = { ...v, ...(pMap[v.profile_id] || {}) }; });
      }
      return rows.map(row => ({
        ...row,
        opportunity_id: row.activity_id,
        volunteer_record_id: row.volunteer_id,
        volunteer_id: volunteerMap[row.volunteer_id]?.profile_id || row.volunteer_id,
        volunteer_name: volunteerMap[row.volunteer_id]?.full_name || "Volunteer",
        volunteer_phone: volunteerMap[row.volunteer_id]?.phone || ""
      }));
    },

    getApplicationMessages: async (applicationId) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(applicationId)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb
        .from("application_messages")
        .select("id, application_id, sender_id, sender_role, message, created_at")
        .eq("application_id", applicationId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw new Error("Could not load conversation: " + error.message);
      return data || [];
    },

    sendApplicationMessage: async ({ applicationId, senderId, senderRole, message }) => {
      const cleanMessage = String(message || "").trim();
      if (!cleanMessage) throw new Error("Please enter a message.");
      if (cleanMessage.length > 4000) throw new Error("Messages must be 4,000 characters or fewer.");
      if (!applicationId || !senderId) throw new Error("Conversation or sender information is missing.");
      if (!["volunteer", "home", "admin"].includes(senderRole)) throw new Error("Invalid sender role.");

      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(applicationId)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb
        .from("application_messages")
        .insert({
          application_id: applicationId,
          sender_id: senderId,
          sender_role: senderRole,
          message: cleanMessage
        })
        .select("id, application_id, sender_id, sender_role, message, created_at")
        .single();
      if (error) throw new Error("Could not send message: " + error.message);
      return data;
    },

    getApplicationById: async (id) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(id)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("applications").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error("Could not load application: " + error.message);
      return data ? { ...data, opportunity_id: data.activity_id, volunteer_record_id: data.volunteer_id } : null;
    },

    submitApplication: async (appData) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(appData.volunteer_id)))) throw new Error("Invalid record identifier.");
      const { data: volunteer, error: vError } = await sb.from("volunteers").select("id").eq("profile_id", appData.volunteer_id).single();
      if (vError || !volunteer) throw new Error("Your volunteer profile is not set up in the shared database yet. Please complete your profile and try again.");
      const { data, error } = await sb.from("applications").insert({
        activity_id: appData.opportunity_id,
        volunteer_id: volunteer.id,
        volunteer_note: (appData.volunteer_note || "").trim() || null,
        status: "applied"
      }).select("*").single();
      if (error) {
        if (error.code === "23505") throw new Error("You have already applied for this activity.");
        throw new Error("Could not submit application: " + error.message);
      }
      return { ...data, opportunity_id: data.activity_id, volunteer_id: appData.volunteer_id, volunteer_record_id: data.volunteer_id };
    },

    updateApplicationStatus: async (applicationId, status, coordinatorNote = "") => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(applicationId)))) throw new Error("Invalid record identifier.");
      const { data, error } = await sb.from("applications").update({
        status,
        coordinator_note: (coordinatorNote || "").trim() || null,
        reviewed_at: new Date().toISOString()
      }).eq("id", applicationId).select("*").single();
      if (error) throw new Error("Could not update application: " + error.message);
      return { ...data, opportunity_id: data.activity_id, volunteer_record_id: data.volunteer_id };
    },

    recordAttendance: async ({ applicationId, status, markedByUserId }) => {
      if (status !== "present") throw new Error("Only present attendance can be credited from this screen.");
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(applicationId)))) throw new Error("Invalid record identifier.");
      const { data: app, error: appError } = await sb.from("applications").select("id, activity_id, volunteer_id, status").eq("id", applicationId).single();
      if (appError || !app) throw new Error("Could not find this volunteer application: " + (appError?.message || ""));
      if (!["approved", "attended"].includes(app.status)) throw new Error("Only approved volunteers can be marked present.");
      const { data: activity, error: activityError } = await sb.from("activities").select("id, title, date, home_id, duration_hours").eq("id", app.activity_id).single();
      if (activityError || !activity) throw new Error("Could not load the activity: " + (activityError?.message || ""));
      const hours = Number(activity.duration_hours) || 2;
      const { error: attendanceError } = await sb.from("attendance").upsert({ activity_id: app.activity_id, volunteer_id: app.volunteer_id, status: "present", hours, marked_at: new Date().toISOString() }, { onConflict: "activity_id,volunteer_id" });
      if (attendanceError) throw new Error("Could not save attendance: " + attendanceError.message);
      const { error: updateError } = await sb.from("applications").update({ status: "attended", reviewed_at: new Date().toISOString() }).eq("id", applicationId);
      if (updateError) throw new Error("Attendance was saved, but application status could not be updated: " + updateError.message);
      return { id: applicationId, application_id: applicationId, opportunity_id: activity.id, opportunity_title: activity.title, volunteer_record_id: app.volunteer_id, home_id: activity.home_id, date: activity.date, hours_credited: hours, marked_by: markedByUserId, marked_at: new Date().toISOString(), status: "present" };
    },

    getAttendanceHistoryByVolunteer: async (volunteerId) => {
      const sb = client();
      if (!(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(volunteerId)))) throw new Error("Invalid record identifier.");
      const { data: volunteer, error: volunteerError } = await sb.from("volunteers").select("id").eq("profile_id", volunteerId).maybeSingle();
      if (volunteerError) throw new Error("Could not load volunteer attendance: " + volunteerError.message);
      if (!volunteer) return [];
      const { data, error } = await sb.from("attendance").select("*, activities(title, date, home_id)").eq("volunteer_id", volunteer.id).order("marked_at", { ascending: false });
      if (error) throw new Error("Could not load attendance history: " + error.message);
      return (data || []).map(row => ({ id: row.id, opportunity_id: row.activity_id, opportunity_title: row.activities?.title || "Volunteer activity", home_id: row.activities?.home_id || "", date: row.activities?.date || "", hours_credited: Number(row.hours || 0), status: row.status, marked_at: row.marked_at }));
    },

    getPublicCatalog: async () => {
      const { data, error } = await client().from("site_catalog")
        .select("homes, opportunities, stats, updated_at").eq("id", true).single();
      if (error || !data) throw new Error("Could not load current opportunities. Please try again.");
      return data;
    },

    submitFeedback: async ({ opportunity_id, from_user_id, rating, comments }) => {
      const sb = client();
      const { data: volunteer, error: volunteerError } = await sb.from("volunteers")
        .select("id").eq("profile_id", from_user_id).single();
      if (volunteerError || !volunteer) throw new Error("Could not load your volunteer profile.");
      const { data: activity, error: activityError } = await sb.from("activities")
        .select("home_id").eq("id", opportunity_id).single();
      if (activityError || !activity) throw new Error("Could not load this activity.");
      const { data, error } = await sb.from("feedback").insert({
        activity_id: opportunity_id, volunteer_id: volunteer.id, home_id: activity.home_id,
        rating, comment: String(comments).trim()
      }).select("id").single();
      if (error?.code === "23505") throw new Error("You have already submitted feedback for this activity.");
      if (error) throw new Error("Could not save feedback: " + error.message);
      return data;
    },

    getFeedbackForOpportunity: async (activityId) => {
      const { data, error } = await client().from("feedback").select("id,rating,comment,created_at")
        .eq("activity_id", activityId).order("created_at", {ascending:false});
      if (error) throw new Error("Could not load feedback: " + error.message);
      return data || [];
    },
  };
})();
