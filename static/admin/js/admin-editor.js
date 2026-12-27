(() => {
"use strict";
const editor=document.querySelector("[data-admin-editor]");
if(!editor)return;
editor.querySelectorAll("input[maxlength],textarea[maxlength]").forEach((field)=>{
 const update=()=>{
  const max=Number(field.maxLength); if(!Number.isFinite(max)||max<=0)return;
  let counter=field.parentElement.querySelector(":scope > .admin-editor-counter");
  if(!counter){counter=document.createElement("output");counter.className="admin-editor-counter";counter.setAttribute("aria-live","polite");field.insertAdjacentElement("afterend",counter);}
  const remaining=max-field.value.length;counter.textContent=field.value.length+" / "+max;
  counter.dataset.state=remaining<=0?"limit":remaining<=Math.ceil(max*.08)?"near":"ok";
 };
 field.addEventListener("input",update);update();
});
editor.addEventListener("change",(event)=>{
 const field=event.target;if(!(field instanceof HTMLInputElement)||field.type!=="file"||!field.files?.length)return;
 const file=field.files[0];if(!file.type.startsWith("image/"))return;
 const host=field.closest(".form-row")||field.parentElement;let preview=host.querySelector(".admin-editor-file-preview");
 if(!preview){preview=document.createElement("img");preview.className="admin-editor-file-preview";preview.alt="Предпросмотр выбранного изображения";field.insertAdjacentElement("afterend",preview);}
 if(preview.dataset.objectUrl)URL.revokeObjectURL(preview.dataset.objectUrl);
 preview.dataset.objectUrl=URL.createObjectURL(file);preview.src=preview.dataset.objectUrl;preview.hidden=false;
});
editor.querySelectorAll("textarea").forEach((field)=>{
 const resize=()=>{field.style.height="auto";field.style.height=Math.min(Math.max(field.scrollHeight,170),620)+"px";};
 field.addEventListener("input",resize);resize();
});
})();
