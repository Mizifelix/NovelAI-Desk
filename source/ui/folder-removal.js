function bindFolderRemoval(){
  const dialog=document.createElement('dialog');dialog.id='removeFolderDialog';
  dialog.innerHTML='<form method="dialog"><h2>删除分类</h2><p id="removeFolderText"></p><div class="actions"><button value="cancel">取消</button><button id="removeFolderConfirm" type="button">移到未分类并删除文件夹</button></div></form>';
  document.body.append(dialog);
  let target=null,busy=false;
  $('deleteFolderBtn').onclick=()=>{
    if(!galleryFolder||busy)return;
    target=galleryFolder;
    const count=folders.find(f=>f.name===target).count;
    $('removeFolderText').textContent=`删除“${target}”，保留其中 ${count} 张图片并移到“未分类”。`;
    dialog.showModal();
  };
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  $('removeFolderConfirm').onclick=async()=>{
    if(busy)return;
    busy=true;for(const button of dialog.querySelectorAll('button'))button.disabled=true;
    try{
      await flush();await galleryFolderSave;
      const result=await api.delete_folder(target);
      if(galleryFolder===target)galleryFolder='';
      if(archiveFolder===target)archiveFolder='';
      if(workflow&&workflow.folder===target)workflow.folder='';
      for(const task of generationJobs.values())if(task.folder===target)task.folder='';
      for(const task of failedGenerationJobs.values())if(task.folder===target)task.folder='';
      await refreshImages();
      const id=selected?.id;
      if(id&&result.ids.includes(id)){
        const fresh=await api.image(id);
        if(selected?.id===id){selected=fresh;$('imageTitle').title=fresh.path;syncImageNamingUI();}
      }
      dialog.close();toast(`已删除分类，${result.count} 张图片已移到未分类`);
    }catch(error){toast(error.message||String(error));}
    finally{busy=false;for(const button of dialog.querySelectorAll('button'))button.disabled=false;}
  };
}
