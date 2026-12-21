const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
function db(client) {
  const ctx=vm.createContext({window:{_supabaseClient:client},console,Intl});
  vm.runInContext(read('js/db.js'),ctx);
  return vm.runInContext('SahaayaDB',ctx);
}
test('repository fails closed instead of reporting demo data or local writes',async()=>{
  const repo=db(null);
  for(const f of ['getUsers','getHomes','getOpportunities','getPublicCatalog'])
    await assert.rejects(repo[f](),/not connected/);
  assert.equal(repo.resetToDemoSeed,undefined);
  assert.doesNotMatch(read('js/db.js'),/localStorage|INITIAL_SEED|password: "demo"/);
});
test('public catalog returns only the real response, including empty states',async()=>{
  const payload={homes:[],opportunities:[],stats:{verified_homes:0,volunteer_hours:0,completed_moments:0}};
  let table,selected;
  const repo=db({from(t){table=t;return {select(s){selected=s;return this},eq(){return this},single:async()=>({data:payload,error:null})}}});
  assert.equal(await repo.getPublicCatalog(),payload);
  assert.equal(table,'site_catalog');
  assert.equal(selected,'homes, opportunities, stats, updated_at');
});
test('catalog read failure is explicit',async()=>{
  const repo=db({from(){return {select(){return this},eq(){return this},single:async()=>({error:{message:'connection failed'}})}}});
  await assert.rejects(repo.getPublicCatalog(),/Could not load current opportunities/);
});
test('upcoming activities compare dates in India Standard Time, not browser local timezone',()=>{
  const repo=db(null);
  const now=new Date('2026-12-21T06:00:00Z'); // 11:30 in India
  assert.equal(repo.isUpcoming({date:'2026-12-21',time_start:'11:29:59'},now),false);
  assert.equal(repo.isUpcoming({date:'2026-12-21',time_start:'11:30'},now),true);
  assert.equal(repo.isUpcoming({date:'2026-12-22',time_start:'09:00:00'},now),true);
  assert.equal(repo.isUpcoming({date:'2026-12-20',time_start:'23:59:59'},now),false);
});
test('landing controls rely on catalog data instead of seeded matches and hardcoded statistics',()=>{
  for(const f of ['app.js','index.html','js/landing-interactions.js']){
    assert.doesNotMatch(read(f),/Sunday Social Afternoon|Silver Springs Home|1,240\+|finderMatches|const counts\s*=\s*\{/i);
  }
  assert.match(read('js/landing-interactions.js'),/await SahaayaDB.getPublicCatalog\(\)/);
  assert.match(read('js/volunteer-portal.js'),/opp.id === requestedActivity/);
  assert.match(read('js/home-portal.js'),/await SahaayaDB.updateOpportunity\(editing.id,payload\)/);
});
