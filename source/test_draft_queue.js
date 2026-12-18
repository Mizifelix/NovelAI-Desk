'use strict';
// Offline bridge checks: no browser, model calls or filesystem writes.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const fields={},noop=()=>{},messages=[];
const context=vm.createContext({
  assert,noop,messages,setTimeout,clearTimeout,setImmediate,
  window:{addEventListener:noop},ResizeObserver:class{},IntersectionObserver:class{},
  document:{getElementById:id=>fields[id]??={}},
  ensurePromptCores:value=>value,rememberAIAppliedTarget:noop,appendChatViewWarning:noop,
  planChatReplacement:result=>({draft:result}),renderConciseAutoAudit:noop,preciseReferences:()=>[]
});
for(const name of ['app.js','ai-prompt-versions.js','continuous-generation.js']){
  const filename=path.join(__dirname,'ui',name);
  vm.runInContext(fs.readFileSync(filename,'utf8'),context,{filename});
}

async function check(){
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  renderDraft=renderPresets=syncImagePromptVersionUI=scheduleSendFilterPreview=noop;
  toast=text=>messages.push(text);
  const calls=[],overlay=Promise.withResolvers();
  api={
    save_send_filter:()=>overlay.promise,
    save_draft:async(value,id)=>{
      calls.push('save');
      return {saved:true,image_id:id,prompt_revision:value.prompt_revision};
    },
    ai_apply_target:async(target,plan,returnDraft)=>{
      assert.equal(returnDraft,true);calls.push('apply');
      return {...plan.draft,prompt_revision:target.draft.prompt_revision+1,prompt_version:'ai'};
    }
  };
  draftImageId='image';draft={positive:'start',model:'test',prompt_revision:1};
  const target=()=>({kind:'image',image_id:draftImageId,draft:clone(draft)});
  const fill=(bound=target())=>applyChatTargetResult({...bound.draft,positive:'reply'},bound,{});

  // A failed write is reported and remains dirty. Retry must not queue behind an
  // unrelated preference RPC, and must not recursively wait on the document queue.
  await assert.rejects(queueDraftSave(async()=>{throw Error('write failed');}),/write failed/);
  await saveChain;
  assert.equal(draftDirty,true);assert.equal(draftSavePending,null);
  const writing=persistSendFilter();
  assert.equal(await fill(),true);
  assert.deepEqual(calls,['save','apply']);
  assert.equal(draft.positive,'reply');assert.equal(draftDirty,false);
  assert.equal(flushDirtyDraft(),null);
  assert.equal(await fill(),true);
  assert.deepEqual(calls,['save','apply','apply']);
  overlay.reject(Error('preference failed'));
  await assert.rejects(writing,/preference failed/);
  assert.match(messages[0],/preference failed/);

  const beforeEdit=target();
  draftDirty=true;++draftDirtyRevision;draft.positive='mine';
  assert.equal(await fill(beforeEdit),false);
  assert.equal(draft.positive,'mine');assert.equal(calls.length,3);
  const saving=flushDirtyDraft();
  assert.equal(saving,flushDirtyDraft());
  await saving;
  assert.equal(draftDirty,false);assert.equal(calls.length,4);
  const apply=api.ai_apply_target,late=Promise.withResolvers();
  api.ai_apply_target=()=>late.promise;
  const editing=fill();
  await tick();
  draftDirty=true;++draftDirtyRevision;draft.positive='newer edit';
  late.resolve({...draft,positive:'stale reply',prompt_revision:4});
  assert.equal(await editing,false);
  assert.equal(draft.positive,'newer edit');assert.equal(draft.prompt_revision,4);
  await flushDirtyDraft();
  const switched=Promise.withResolvers();
  api.ai_apply_target=()=>switched.promise;
  const background=fill();
  await tick();draftImageId='other';draft={positive:'other'};
  switched.resolve({positive:'old target'});
  assert.equal(await background,true);assert.equal(draft.positive,'other');
  api.ai_apply_target=apply;

  draftImageId=null;draft={positive:'ordinary'};
  const ordinary=()=>fill({kind:'draft',image_id:null,draft:clone(draft)});
  api.checkpoint=async()=>{throw Error('checkpoint failed');};
  await assert.rejects(ordinary(),/checkpoint failed/);
  assert.equal(draft.positive,'ordinary');
  api.checkpoint=async()=>{};
  assert.equal(await ordinary(),true);assert.equal(draft.positive,'reply');
  Object.assign(globalThis,{aiAutoGenerateEnabled:false,advancedPromptsActive:()=>false,currentCoreReviewDraft:()=>draft});
  const old=captureChatTarget();
  ++ordinaryDraftRevision;
  assert.equal(await fill(old),false);
  const gate=Promise.withResolvers();api.checkpoint=()=>gate.promise;
  const mutating=ordinary();
  await tick();draft.positive='edited';gate.resolve();
  assert.equal(await mutating,false);assert.equal(draft.positive,'edited');

  const tokens=Promise.withResolvers();let reads=0;
  api.prompt_tokens=()=>{++reads;return tokens.promise;};
  const a=cachedPromptCounts('model',{a:'text'}),b=cachedPromptCounts('model',{b:'text'});
  tokens.resolve({counts:{a:5}});
  assert.equal((await a).counts.a,5);assert.equal((await b).counts.b,5);
  assert.equal(reads,1);assert.equal(promptTokenReads.size,0);
  api.prompt_tokens=async()=>{throw Error('token failed');};
  await assert.rejects(cachedPromptCounts('model',{c:'retry'}),/token failed/);
  assert.equal(promptTokenReads.size,0);

  let quotes=0,repaints=0;
  draft={model:'test',width:832,height:1216,count:1,steps:28,positive:'not needed for cost'};
  api.quote_cost=async job=>{assert.ok(!('positive' in job));++quotes;return {known:false};};
  renderCost=noop;
  scheduleCost();scheduleCost();
  await new Promise(resolve=>setTimeout(resolve,180));
  scheduleCost();
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(quotes,1);
  generationJobs.set(1,{pending:new Set(['r']),states:{}});
  api.generation_status=async()=>({r:{status:'running'}});
  renderGenerationJobs=()=>++repaints;
  await refreshGenerationStatus();await refreshGenerationStatus();
  assert.equal(repaints,1);

  const view={mode:'continuous',editRevision:0};
  api.continuous_last=async()=>{throw Error('temporary failure');};
  await loadSequenceView(view);
  assert.equal(view.error,true);assert.equal(view.loading,false);
  api.continuous_last=async()=>null;
  await loadSequenceView(view);
  assert.equal(view.error,false);
}
const timeout=setTimeout(()=>{throw Error('draft queue stalled');},5000);
vm.runInContext('('+check.toString()+')()',context)
  .then(()=>console.log('draft queue, AI commit, render coalescing: OK'))
  .finally(()=>clearTimeout(timeout));
