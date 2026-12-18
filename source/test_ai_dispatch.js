'use strict';
// Offline smoke test: real send, draft commit, task polling and generation receipt.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fields = {}, timers = new Set();
const context = vm.createContext({
  assert, timers, tick: () => new Promise(resolve => setImmediate(resolve)),
  setTimeout(callback) { timers.add(callback); return callback; },
  clearTimeout(callback) { timers.delete(callback); },
  window: {addEventListener() {}}, ResizeObserver: class {}, IntersectionObserver: class {},
  Option: class { constructor(text, value) { Object.assign(this, {text, value}); } },
  document: {getElementById: id => fields[id] ??= {
    value:'', dataset:{}, options:[], setAttribute(){}, classList:{toggle(){}},
    add(option) { this.options.push(option); }
  }}
});
for (const file of ['app.js','ai-auto-generation.js','ai-workspaces.js','ai-status.js','chatgpt.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'ui',file),'utf8'), context, {filename:file});
}

async function run() {
  const quote = Promise.withResolvers(), applied = Promise.withResolvers(), rules = Promise.withResolvers();
  const held = new Promise(() => {}), noop = () => {};
  const events = [], warnings = [], jobs = [];
  let next = 0, gallery = 0, tabs = 0, workspaceWrites = 0;
  Object.assign(globalThis, {
    currentAI: () => 'demo', currentAIModel: () => 'model', newPromptCoreId: () => String(++next),
    aiRequestSelection: () => ({pid:'demo',model:'model',reasoning:{}}),
    aiAttachments: [], aiAttachmentPending: new Set(), aiOptions: {image_input:true},
    aiOptionsSaving:false, aiModelSaving:false,
    aiAttachmentScope: () => ({key:visibleChatKey()}), quicktagAIScope:visibleChatKey,
    usesImageInformation:noop, referenceSnapshots:() => [], aiSkillSelection:noop,
    rememberSentAIInstruction:async () => { throw Error('instruction'); },
    effectiveSendFilter:() => ({}), advancedPromptsActive:() => false, currentCoreReviewDraft:() => draft,
    captureWorkspaceSendFilter:sourceWorkspace => ({sourceWorkspace,sourceLocalFilter:null}),
    mergeWorkspaceSendFilter:() => ({}), renderAIAttachments:noop, updateAIAttachments:noop,
    conciseModeEnabled:false, renderFailureAnalysis:noop, maybeAnalyzeFailures:noop,
    refreshV2WorkspaceTabs:() => ++tabs, syncImageNamingUI:noop, syncWorkflowCoreUI:noop
  });
  renderChatTaskCounts = renderChatState = renderPresets = renderDraft = appendChatViewWarning = noop;
  refreshGalleryTaskOrder = () => ++gallery;
  chatActionsBusy = () => false;
  chatContext = () => ({});
  planChatReplacement = result => ({draft:result});
  toast = text => warnings.push(text);
  runGenerationTask = async task => { jobs.push(task); task.completed = task.count; };
  chatConversationWorkspace = 'draft'; chatConversationProvider = 'demo';
  chatConversations = {active:'c',items:[{id:'c',title:'test'}]};
  aiWorkspaceStates.set('draft',{active:'demo',profiles:{demo:{model:'model',options:{},profile_id:null}}});
  aiAutoGenerateEnabled = true;
  draft = {model:'model',positive:'before',negative:'',characters:[],seed:7,count:1};
  api = {
    quote_cost:() => { events.push('quote'); return quote.promise; },
    save_ai_workspace:() => { workspaceWrites++; return held; },
    ai_applied:() => applied.promise, ai_request_status:() => held,
    ai_generation_status:() => held,
    ai_conversations:() => { events.push('history'); return held; },
    ai_auto_generation_snapshot:async () => ({draft:clone(draft),filter:{}}),
    ai_ask:async () => { events.push('ask'); return {prompts:{...draft,positive:'after'}}; },
    checkpoint:async () => events.push('checkpoint'),
    save_draft:async () => { events.push('save'); return {saved:true,image_id:null}; }
  };
  async function send() {
    $('chatInput').value = 'edit';
    let done = false;
    const result = sendChatPrompt().then(() => { done = true; });
    await tick();
    assert.ok(done, 'a noncritical RPC blocked the send');
    await result;
    const task = selectedAIRequest();
    assert.equal(isAIRequestActive(task),false);
    assert.equal($('chatManualApply').disabled,false);
    assert.equal($('aiStatusClear').disabled,false);
    assert.doesNotMatch($('chatStatus').textContent,/正在发送|等待填入|正在填入/);
    assert.equal(timers.size,0);
    return task;
  }

  sendFilterWrite=rules.promise;
  const first = await send();
  assert.equal(workspaceWrites,1);
  assert.equal(await Promise.race([aiChoiceSaving,tick().then(() => 'blocked')]),undefined);
  assert.deepEqual(events,['quote','ask','checkpoint','save','history']);
  assert.equal(draft.positive,'after');
  assert.equal(first.activity.status,'applied');
  assert.equal(jobs.length,0);
  rules.resolve();
  sendFilterWrite=null;
  await tick();
  assert.ok(first.autoGenerationReceipt.snapshot);
  assert.equal(jobs.length,0);
  quote.resolve({known:true,per_image:9});
  await tick();
  assert.equal(jobs.length,1); assert.equal(jobs[0].maxCost,9);
  assert.equal(isAIRequestActive(first),false);
  applied.resolve({...first.activity,auto_generation:{status:'running'}});
  await tick();
  assert.equal(first.activity.auto_generation.status,'completed');
  assert.equal(isAIRequestActive(first),false);

  draftDirty = true; draft.positive = 'edited';
  let saves = 0;
  api.save_draft = async () => {
    if (++saves===1) throw Error('draft save');
    return {saved:true,image_id:null};
  };
  api.ai_conversations = async () => { throw Error('history read'); };
  api.quote_cost = async () => { throw Error('quote failed'); };
  api.ai_applied = async () => { throw Error('status write'); };
  assert.equal((await send()).activity.status,'applied');
  assert.equal(saves,2); assert.equal(draft.positive,'after'); assert.equal(jobs.length,1);
  for(const reason of ['draft save','history read','quote failed','status write','instruction'])
    assert.ok(warnings.some(message => message.includes(reason)),reason);

  aiAutoGenerateEnabled = draftDirty = false;
  api.checkpoint = async () => { throw Error('commit failed'); };
  assert.equal((await send()).activity.status,'not_applied');
  assert.equal($('chatManualApply').hidden,false);
  api.checkpoint = noop;
  await applyPendingChatResult();
  assert.equal(selectedAIRequest().activity.status,'applied');
  assert.equal(selectedAIRequest().applying,false);

  const reply = Promise.withResolvers();
  api.ai_ask = () => reply.promise;
  $('chatInput').value = 'slow';
  const waiting = sendChatPrompt(), task = selectedAIRequest();
  const baseline = [gallery,tabs];
  for(let i=1;i<=20;i++)updateAIRequest(task,{...task.activity,status:'receiving',received_chars:i,raw_text:'x'.repeat(i)});
  updateAIRequest(task,{...task.activity,elapsed:2});
  assert.equal($('aiResponseText').textContent,'x'.repeat(20));
  assert.deepEqual([gallery,tabs],baseline);
  draft.positive = 'newer edit';
  reply.resolve({prompts:{...draft,positive:'stale'}});
  await waiting;
  assert.equal(draft.positive,'newer edit');
  assert.equal(task.activity.status,'not_applied'); assert.equal(isAIRequestActive(task),false);
  const stale = Promise.withResolvers();
  api.ai_ask = async () => { throw Error('offline'); };
  api.ai_request_status = () => stale.promise;
  const failed = await send();
  assert.equal(failed.activity.status,'error');
  assert.equal($('chatInput').value,'edit');
  stale.resolve({...failed.activity,status:'receiving'});
  await tick();
  assert.equal(failed.activity.status,'error');

  // A task discovered during a workspace restore has no local send() finally.
  const remote = {...failed,id:'remote',owned:false,running:true,activity:{...failed.activity,status:'waiting'}};
  aiRequests.set(remote.id,remote);
  api.ai_request_status = async () => null;
  watchAIRequest(remote);
  const [poll] = timers;
  timers.delete(poll); await poll();
  assert.equal(remote.activity.status,'incomplete');
  assert.equal(isAIRequestActive(remote),false); assert.equal(timers.size,0);

  // Account and history start together; no early publication or wait for the
  // still-held passive workspace save from the original submission.
  const account = Promise.withResolvers(), reads = [];
  const profile={id:'demo',model:'model'};
  Object.assign(globalThis,{
    aiState:{active:'demo',profiles:[profile]}, aiProfile:()=>profile, localAIProfiles:{},
    aiModelCatalogs:new Map(), aiModelCatalog:[], currentAIProfile:()=>profile,
    aiSelecting:false, aiModelsLoading:false, aiModelsError:false, aiModelsRequest:0,
    aiOptionsRequest:0, aiOptionsLoading:false, aiOptionsReady:()=>false,
    renderAPIModelPicker:noop, renderAIOptionChoices:noop, loadSelectedAIModels:noop,
    stageDefaultAIInstruction:noop, syncAIQuickWorkspacePreset:noop
  });
  aiWorkspaceDefaults={profiles:{chatgpt:{profile_id:null,model:''}}};
  aiWorkspaceReady=true;
  setChatModelCatalog=restoreAIWorkspaceView=loadAIActivity=noop;
  renderChatConversations=()=>reads.push('render');
  api.chatgpt_status=()=>{reads.push('account');return account.promise;};
  api.ai_conversations=async()=>{reads.push('history');return chatConversations;};
  const restoring=applyAIWorkspace();
  await tick(); assert.deepEqual(reads,['account','history']);
  account.resolve({sharing:false}); await tick();
  assert.equal(aiSelecting,false);
  await restoring;
  assert.deepEqual(reads,['account','history','render']);
}

vm.runInContext('('+run.toString()+')()',context).then(
  () => console.log('AI dispatch, writeback, generation and polling: OK'),
  error => { console.error(error); process.exitCode=1; }
);
