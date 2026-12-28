type Receipt = (value: ReviewId) => void | Promise<unknown>;

// A rendered receipt is not a permission verdict. Only the existing
// explicit Allow once / Deny / In terminal buttons submit a decision.
function createPending(root: Document | ShadowRoot = document, signal?:AbortSignal) {
  const queue=root.getElementById('message-queue')!;
  let stamp='',receipt='',check: (()=>void) | undefined;
  document.addEventListener('visibilitychange',()=>check?.(),{signal});
  function update(id: string | undefined, data: QueueSnapshot | undefined, review: Review | undefined, acknowledge: Receipt) {
    const next=JSON.stringify([id,data]);
    if(stamp!==next){
      stamp=next;
      queue.replaceChildren();
      const rows=data?.rows || [];
      queue.hidden=!rows.length && !data?.pending;
      if(!queue.hidden && data){
        const heading=document.createElement('strong');
        heading.textContent=rows.length?`Queued · ${data.count}`:'Queued · text unavailable from Pi';
        queue.append(heading);
        for(const row of rows){
          const item=document.createElement('div');
          const label=document.createElement('small');
          label.textContent=row.kind==='followUp'?'Follow-up':'Steer';
          const body=document.createElement('span');
          body.textContent=row.text+(row.clipped?'…':'');
          item.append(label,body);
          queue.append(item);
        }
        if(data.count>rows.length) queue.append(`+ ${data.count-rows.length} more`);
      }
    }
    if(!review){check=undefined;receipt='';return;}
    check=()=>{
      const card=root.querySelector('#questions .permission-request');
      if(receipt===review.nonce || document.hidden || !card?.getClientRects?.().length) return;
      receipt=review.nonce;
      const {nonce,requestId}=review;
      Promise.resolve(acknowledge({nonce,requestId})).catch(()=>{if(receipt===nonce) receipt='';});
    };
    check();
  }
  return update;
}
Object.assign(window, {piPending:createPending});
