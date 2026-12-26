'use strict';

// WebView2 may inject its native API after the document has loaded.
(() => {
  if (!document.documentElement.hasAttribute('data-mobile-server') || window.pywebview?.api) return;
  document.body.classList.add('remote-web-client');
  document.querySelector('meta[name="viewport"]').content='width=device-width, initial-scale=1, viewport-fit=cover';
  document.head.insertAdjacentHTML('beforeend',
    '<meta name="theme-color" content="#24201b"><meta name="mobile-web-app-capable" content="yes">'+
    '<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png">');
  if(window.isSecureContext && 'serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').catch(error=>console.error('无法注册工作台 Service Worker',error));
  }

  let pairing=false;
  const artistKey='novelai-desk-artist-ai-image';
  async function call(method,args){
    // This preference belongs to the phone, not the desktop's settings.
    if(method==='save_artist_ai_image'){
      localStorage.setItem(artistKey,JSON.stringify(args[0]));
      return args[0];
    }
    const response=await fetch('/api/'+encodeURIComponent(method),{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({args})
    });
    if(response.status===401&&!pairing){
      pairing=true;
      alert(DeskI18n.translate('配对已失效，请在电脑上查看新的配对码并重新输入。'));
      location.replace('/');
    }
    const message=await response.json();
    if(!response.ok||message.error)throw Error(message.error||response.statusText);
    if(method==='bootstrap'&&localStorage.getItem(artistKey)!==null)
      message.result.artist_ai_image=JSON.parse(localStorage.getItem(artistKey));
    return message.result;
  }
  // Cache method identities: galleryCacheAPI compares the original draft loaders by reference.
  window.pywebview={api:new Proxy(Object.create(null),{get(methods,name){
    if(typeof name!=='string'||name==='then')return;
    return methods[name]??=(...args)=>call(name,args);
  }})};
  window.addEventListener('DOMContentLoaded',()=>window.dispatchEvent(new Event('pywebviewready')),{once:true});
})();

function bindMobileControls(){
  if(document.body.classList.contains('remote-web-client')){
    // Open the native picker in the tap itself, before any asynchronous draft flush.
    const picker=$('mobileImagePicker');
    const pick=importFiles=>()=>{
      picker.onchange=()=>{
        const files=[...picker.files];
        picker.value='';
        if(files.length)return importFiles(files).catch(error=>toast(error.message,true));
      };
      picker.click();
    };
    $('preciseReferenceImport').onclick=pick(addPreciseReferenceFiles);
    $('importBtn').onclick=$('emptyImport').onclick=pick(async files=>{
      const ids=[];
      try{
        for(const file of files){
          if(files.length>1)showImageImportProgress(ids.length+1,files.length);
          if(file.size>50*1024*1024)throw Error(file.name+' 超过 50 MB');
          ids.push(await api.import_bytes(file.name,await readDroppedFile(file)));
        }
      }catch(error){return showImageImportFailure('已导入 '+ids.length+' 张，'+error.message);}
      await finishImageImport(ids);
    });
    $('exportBtn').onclick=()=>{
      const link=document.createElement('a');
      link.download=selected.id+'.png';
      link.href=dragExportBase+'/'+encodeURIComponent(selected.id)+'/'+encodeURIComponent(link.download);
      link.click();
    };
    $('accountStartHint').textContent='请在电脑端连接 NovelAI 账号，再在这里刷新。请勿通过局域网发送密钥。';
    $('connectBtn').textContent='刷新连接';
    $('token').disabled=true;
    // The model switcher builds its catalog from this selector. Do not offer
    // local CLIs, even if the desktop's current selection is one of them.
    const providers=$('aiProvider');
    new MutationObserver(()=>{
      for(const option of providers.querySelectorAll('option[value^="local_"]')){
        if(!option.selected)option.remove();
        else{
          option.disabled=true;
          option.text=localAIProfiles[option.value].name+' · 仅限电脑端';
          $('apiBilling').textContent='手机端不能使用本机命令行，请切换到已连接的云端模型。';
        }
      }
    }).observe(providers,{childList:true});
    for(const id of Object.keys(localAIProfiles))aiModelCatalogs.set(id,[]);
    $('aiSettingsDialog').addEventListener('beforetoggle',event=>{
      if(event.newState==='open'){
        event.preventDefault();
        toast('请在电脑端管理 AI 连接。');
      }
    });
    return;
  }

  const button=$('mobileConnectBtn'), dialog=$('mobileConnectDialog'), toggle=$('mobileServerToggle');
  const address=$('mobileServerAddress'), qr=$('mobileQrCode'), reset=$('mobileServerReset');
  const status=$('mobileServerStatus'), warning=$('mobileServerWarning');
  async function update(action){
    toggle.disabled=reset.disabled=button.disabled=true;
    const previous=address.value;
    try{
      const state=await api[action]();
      button.classList.toggle('online',state.running);
      toggle.setAttribute('aria-pressed',String(state.running));
      toggle.textContent=state.running?'停止手机局域网访问':'开启手机局域网访问';
      toggle.classList.toggle('primary',!state.running);
      status.textContent=state.running?'已开启 · 已配对 '+state.client_count+' 台':'局域网访问已关闭';
      warning.textContent=state.warning;
      $('mobilePairDetails').hidden=!state.running;
      $('mobilePairCode').textContent=state.pair_code;
      address.replaceChildren(...state.urls.map(url=>new Option(url,url)));
      address.value=state.urls.includes(previous)?previous:state.primary_url;
      address.disabled=state.urls.length===1;
      address.onchange=()=>{qr.innerHTML=address.selectedIndex>0?state.qr_svgs[address.selectedIndex]:state.qr_svg;};
      address.onchange();
    }catch(error){
      warning.textContent=error.message;
    }finally{
      toggle.disabled=reset.disabled=button.disabled=false;
    }
  }
  button.onclick=()=>{
    dialog.showModal();
    return update('mobile_server_status');
  };
  toggle.onclick=()=>update(button.classList.contains('online')?'stop_mobile_server':'start_mobile_server');
  reset.onclick=()=>update('reset_mobile_token');
  $('mobileCopyLink').onclick=()=>{
    copyText(address.value);
    status.textContent='已复制链接 · 仍须输入配对码';
  };
}

// Keep one live set of controls and drafts when moving between desktop and touch layouts.
document.addEventListener('DOMContentLoaded', () => {
  const phone = matchMedia('(max-width: 768px)');
  const compact = matchMedia('(max-width: 1024px)');
  const body = document.body;
  const nav = $('mobileBottomNav'), drawer = $('mobileAiToggle');
  const menu = $('mobileMoreMenu'), more = $('mobileMoreBtn');
  const header = menu.parentElement;
  const left = header.querySelector('.topbar-left'), actions = header.querySelector('.top-actions');
  const status = $('saveStatus'), next = status.nextElementSibling;
  const layer = $('stageInpaintLayer'), panel = $('imageEditPanel');

  function toggleDrawer(open) {
    body.classList.toggle('mobile-ai-open', open);
    drawer.setAttribute('aria-expanded', String(open));
    if (open) showLeftPanel('chat');
  }

  function select(tab) {
    body.dataset.mobileTab = tab;
    for (const button of nav.children) {
      button.setAttribute('aria-pressed', String(button.dataset.mobileTab === tab));
    }
    body.classList.remove('mobile-painting');
  }

  nav.onclick = event => {
    const button = event.target.closest('[data-mobile-tab]');
    if (!button) return;
    const tab = button.dataset.mobileTab;
    showLineageEditor();
    select(tab);
    if (tab === 'ai') showLeftPanel('chat');
    if (tab === 'editor') closeEditorOverlays();
    if (tab === 'edit') setImageEditOpen(true);
  };
  drawer.onclick = () => {
    showLineageEditor();
    toggleDrawer(!body.classList.contains('mobile-ai-open'));
  };
  $('mobileAiBackdrop').onclick = () => toggleDrawer(false);
  $('mobileAiTools').onclick = event => {
    const button = event.currentTarget, opening = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(opening));
    button.textContent = opening ? '收起快捷工具 ▴' : '快捷指令 · 连续出图 · 反推 ▾';
  };
  menu.addEventListener('click', event => {
    if (event.target.closest('button')) menu.hidePopover();
  });

  const syncPanels = new MutationObserver(() => {
    if (!phone.matches) return;
    if (panel.hidden && body.dataset.mobileTab === 'edit') select('editor');
    if (!panel.hidden && body.dataset.mobileTab !== 'edit') select('edit');
  });
  let painting = false;
  const syncBrush = new MutationObserver(() => {
    const active = !layer.hidden;
    if (active && !painting && phone.matches) {
      select('viewer');
      body.classList.add('mobile-painting');
      toast('在图片上单指涂抹，完成后点「改图」调整参数');
    }
    if (!active) body.classList.remove('mobile-painting');
    painting = active;
  });
  function revealAssistant(event) {
    if (!event.target.closest('#imageEditAskAI, #preciseReferenceAskAI, [data-starter-edit="ai_edit"]')) return;
    if (phone.matches) select('ai');
    else toggleDrawer(true);
  }
  function escapeDrawer(event) {
    if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open')) toggleDrawer(false);
  }

  const viewport = window.visualViewport;
  function fitKeyboard() {
    const keyboard = phone.matches && viewport.scale === 1 && innerHeight - viewport.height > 100;
    body.classList.toggle('mobile-keyboard', keyboard);
    if (keyboard) {
      body.style.setProperty('--mobile-height', viewport.height + 'px');
      const field = document.activeElement;
      const anchor = field === $('chatInput') ? $('chatSend') : field;
      anchor.scrollIntoView({block:'nearest'});
    } else body.style.removeProperty('--mobile-height');
  }
  function reflow() {
    toggleDrawer(false);
    if (compact.matches) {
      menu.append(left, actions);
      more.before(status);
      document.addEventListener('click', revealAssistant, true);
      document.addEventListener('keydown', escapeDrawer);
      syncPanels.observe(panel, {attributes: true, attributeFilter: ['hidden']});
      syncBrush.observe(layer, {attributes: true, attributeFilter: ['hidden']});
      viewport.addEventListener('resize', fitKeyboard);
      select(panel.hidden ? 'editor' : 'edit');
    } else {
      menu.hidePopover();
      header.append(left, actions);
      next.before(status);
      document.removeEventListener('click', revealAssistant, true);
      document.removeEventListener('keydown', escapeDrawer);
      syncPanels.disconnect();
      syncBrush.disconnect();
      viewport.removeEventListener('resize', fitKeyboard);
      delete body.dataset.mobileTab;
      body.classList.remove('mobile-painting');
    }
    fitKeyboard();
  }
  phone.addEventListener('change', reflow);
  compact.addEventListener('change', reflow);
  if (compact.matches) reflow();
});
