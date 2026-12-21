/* One live data controller for the public landing page. */
(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const set = (s,v) => { const el = $(s); if (el) el.textContent = v; };
  const e = SahaayaUI.escapeHtml;
  const categories = Object.fromEntries(SAHAAYA_CONFIG.CATEGORIES.map(c => [c.id,c.label]));
  let catalog = null, loadError = false, loading = false;
  const state = { hours: 1, day: "Sunday", interest: "companionship", finderDay: "sunday", filter: "all", timeFilter: false };
  const countLabel = (n,word) => n + " " + (n===1 ? word : word.endsWith("y") ? word.slice(0,-1)+"ies" : word+"s");
  const scroll = id => document.getElementById(id)?.scrollIntoView({behavior:"smooth",block:"start"});
  const category = a => categories[a.category] || a.category || "Activity";
  const dateLabel = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-IN", {weekday:"short",month:"short",day:"numeric",timeZone:"UTC"});
  const timeLabel = a => (a.time_start || "").slice(0,5) + "–" + (a.time_end || "").slice(0,5);
  const slots = a => Math.max(0, Number(a.spots_needed) - Number(a.spots_filled));
  const duration = a => Number(a.duration_hours || 0);
  const dayMatches = (a,day) => {
    const d = new Date(a.date+"T12:00:00Z").getUTCDay();
    return day.toLowerCase() === "weekday" ? d >= 1 && d <= 5 : day.toLowerCase() === "saturday" ? d === 6 : d === 0;
  };
  const available = () => (catalog?.opportunities || []).filter(a => SahaayaDB.isUpcoming(a) && slots(a) > 0);
  const hourMatches = a => dayMatches(a,state.day) && (state.hours === 3 ? duration(a) >= 3 : duration(a) <= state.hours);
  const finderMatch = () => available().find(a => a.category === state.interest && dayMatches(a,state.finderDay));
  const status = () => loadError ? "Could not load data" : "Loading…";
  function renderHours() {
    let label = (state.hours === 3 ? "3+ hours" : countLabel(state.hours,"hour")) + " · " + state.day;
    set("#hourSummary",label); set("#dockSummary",label);
    const count = available().filter(hourMatches).length;
    set("#hourMatch",catalog ? countLabel(count,"matching activity") : status());
    set("#dockCount",catalog ? countLabel(count,"match") : status());
    for (const b of $$(".hour-chip,.day-chip")) {
      const active = b.dataset.hours ? Number(b.dataset.hours) === state.hours : b.dataset.day === state.day;
      b.classList.toggle("active",active); b.setAttribute("aria-pressed",String(active));
    }
  }
  function renderFinder() {
    const a = finderMatch();
    set("#finderTitle", a?.title || (catalog ? "No matching activity yet" : status()));
    set("#finderText", a ? a.home_name + " · " + dateLabel(a.date) + " · " + a.description : catalog ? "Try another day or interest, or browse all upcoming activities." : "Check back shortly.");
    const button = $("#finderExplore"); if (button) button.textContent = a ? "View match ↗" : "Browse all ↗";
    for (const b of $$(".choice")) {
      const selected = b.closest(".choice-row").dataset.choice === "interest" ? state.interest : state.finderDay;
      const active = b.dataset.value === selected; b.classList.toggle("active",active); b.setAttribute("aria-pressed",String(active));
    }
    set("#matchInterest",categories[state.interest] || state.interest);
    set("#matchDay",state.finderDay[0].toUpperCase()+state.finderDay.slice(1));
    set("#matchHours",$("#hourSummary")?.textContent || "");
    set("#matchTitle",a?.title || "No current match");
    set("#matchArea",a?.area || "");
    set("#matchTime",a ? dateLabel(a.date) + " · " + timeLabel(a) : "");
    set("#matchResult",a ? "MATCH FOUND ✓" : "KEEP EXPLORING");
  }
  function renderHero() {
    const list=available(), a=list[0], button=$(".experience-action");
    set(".hero-livebar span:last-child",catalog ? countLabel(list.length,"upcoming opportunity").replace("opportunitys","opportunities") : status());
    set("#needDay",a ? dateLabel(a.date)+" · "+a.area : "Current opportunities");
    set(".experience-head .status-pill",a ? countLabel(slots(a),"spot") : "—");
    set(".experience-photo .photo-chip",a ? category(a).toUpperCase() : "UPCOMING ACTIVITIES");
    set(".experience-body .verified-line",a ? "✓ "+a.home_name+" · VERIFIED" : "VERIFIED CARE HOMES");
    set(".experience-body h2",a?.title || (catalog ? "No upcoming opportunities yet" : status()));
    set(".experience-body p",a?.description || (catalog ? "New activities will appear here when a verified care home publishes them." : "Real opportunities will appear once connected."));
    const meta=$(".experience-meta");
    if (meta) meta.innerHTML=a ? [dateLabel(a.date),timeLabel(a),countLabel(duration(a),"hour")].map(t=>"<span>"+e(t)+"</span>").join("") : "";
    if(button){button.disabled=!a;button.dataset.activity=a?.id||"";}
  }
  function renderListings() {
    const list=available().filter(a => (state.filter === "all" || a.category === state.filter) && (!state.timeFilter || hourMatches(a)));
    const grid=$("#liveNeeds"); if(!grid)return;
    if(!catalog || !list.length) {
      grid.innerHTML='<p class="catalog-state">'+e(catalog ? (state.timeFilter || state.filter !== "all" ? "No activities match these filters." : "No upcoming activities are currently open. Check back soon.") : status())+'</p>' +
        (loadError ? '<button class="outline-cta" id="catalogRetry">Retry</button>' : state.timeFilter || state.filter!=="all" ? '<button class="outline-cta" id="clearCatalogFilters">Show all activities</button>' : "");
    } else grid.innerHTML=list.map(a=>{
      const imageClass=a.category==="music"?"image-music":a.category==="creative"?"image-creative":"image-conversation";
      return `<article class="need-card opp-card" data-type="${e(a.category)}"><div class="need-image ${imageClass}"><span class="need-tag">${e(category(a))}</span></div><div class="need-content"><div class="home-label">${e(a.home_name)} <span>✓ VERIFIED</span></div><h3>${e(a.title)}</h3><p>${e(a.description)}</p><div class="need-meta"><span>${e(dateLabel(a.date))} · ${e(timeLabel(a))}</span><span>${e(a.area)}</span><span>${e(countLabel(duration(a),"hour"))}</span></div><button class="need-link apply" data-activity="${e(a.id)}">View opportunity <b>↗</b></button></div></article>`;
    }).join("");
    for(const b of $$(".filter")) {b.classList.toggle("active",b.dataset.filter===state.filter);b.setAttribute("aria-pressed",String(b.dataset.filter===state.filter));}
  }
  function renderHomes() {
    const homes=catalog?.homes||[];
    const host=$("#liveHomes");
    if(host) host.innerHTML=homes.length ? homes.map(h=>`<div class="home-row"><span aria-hidden="true">✓</span><div><strong>${e(h.name)}</strong><small>${e([h.area,h.resident_count ? h.resident_count+" residents" : "", "Verified"].filter(Boolean).join(" · "))}</small></div><b>✓</b></div>`).join("") : '<p class="catalog-state">'+e(catalog?"No verified homes listed yet.":status())+'</p>';
    const stats=catalog?.stats;
    set("#publicHomesCount",stats?.verified_homes ?? "—");
    set("#publicHoursCount",stats?.volunteer_hours ?? "—");
    set("#publicMomentsCount",stats?.completed_moments ?? "—");
  }
  function render(){renderHours();renderFinder();renderHero();renderListings();renderHomes();}
  async function refresh(){
    if(loading)return;
    loading=true;
    try{catalog=await SahaayaDB.getPublicCatalog();loadError=false;}
    catch(err){catalog=null;loadError=true;console.warn("Public catalog unavailable:",err.message);}
    finally{loading=false;render();}
  }
  function openActivity(id) {
    const a=available().find(a=>a.id===id);
    if(a) window.openLandingModal("activity",a);
    else {SahaayaUI.showToast("This activity is no longer available.","info");refresh();}
  }
  document.addEventListener("click",event=>{
    const target=event.target.closest?.("button,a"); if(!target)return;
    if(target.dataset.modal){event.preventDefault();window.openLandingModal(target.dataset.modal);return;}
    if(target.matches(".apply")){event.preventDefault();if(!target.disabled)openActivity(target.dataset.activity);return;}
    if(target.matches(".hour-chip,.day-chip")){event.preventDefault(); if(target.dataset.hours)state.hours=Number(target.dataset.hours);else state.day=target.dataset.day;renderHours();renderFinder();if(state.timeFilter)renderListings();return;}
    if(target.matches(".choice")){event.preventDefault();if(target.closest(".choice-row").dataset.choice==="interest")state.interest=target.dataset.value;else state.finderDay=target.dataset.value;renderFinder();return;}
    if(target.matches(".filter,#clearCatalogFilters")){event.preventDefault();state.filter=target.dataset.filter||"all";state.timeFilter=false;renderListings();return;}
    if(target.matches("#finderExplore")){const a=finderMatch();if(a)openActivity(a.id);else{state.filter="all";state.timeFilter=false;renderListings();scroll("moments");}return;}
    if(target.matches("#hourExplore,#dockExplore")){state.filter="all";state.timeFilter=true;renderListings();scroll("moments");return;}
    if(target.matches("#catalogRetry"))refresh();
    if(target.matches("#menuBtn")){const open=$(".site-nav").classList.toggle("menu-open");target.setAttribute("aria-expanded",String(open));}
  });
  $$(".nav-links a").forEach(a=>a.addEventListener("click",()=>{$(".site-nav").classList.remove("menu-open");$("#menuBtn")?.setAttribute("aria-expanded","false");}));
  const dock=$("#hourDock"), hero=$(".hero-product");
  window.addEventListener("scroll",()=>dock?.classList.toggle("visible",scrollY>(hero?.offsetHeight||0)*.72),{passive:true});
  document.addEventListener("DOMContentLoaded",()=>{render();refresh();});
  window.addEventListener("focus",refresh);
  setInterval(()=>{if(!document.hidden)refresh();},60000);
  document.documentElement.classList.add("sahaaya-interactions-ready");
})();
