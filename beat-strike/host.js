// The shell keeps the current lobby, user and scores alive while playing.
// Only the launcher loads with TV Game Night. The iframe owns WebHID and audio.
(() => {
  const launch = document.getElementById('beat-strike-launch');
  if (!launch) return;
  const gameUrl = new URL('./index.html', document.currentScript.src);
  launch.addEventListener('click', () => {
    if (document.getElementById('beat-strike-host')) return;
    const modal = document.createElement('dialog');
    modal.id = 'beat-strike-host';
    modal.setAttribute('aria-label','Beat Strike');
    modal.style.cssText = 'background:#080723;color:white;inset:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;overflow:hidden';
    const frame = document.createElement('iframe');
    frame.title = 'Beat Strike';
    frame.allow = "hid 'self'; fullscreen 'self'; autoplay 'self'";
    frame.src = gameUrl.href;
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn-ghost';
    back.style.cssText = 'position:absolute;top:20px;left:20px;z-index:1;background:#100e30';
    back.textContent = 'Torna a TV Game Night';
    back.onclick = () => modal.close();
    modal.append(back,frame);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let ready = false;
    let round;
    const seen=new Set();
    async function credit(r){
      if(r.pending || r.saved || !r.score)return;
      r.pending=true;
      let status;
      try{
        status=typeof creditBeatStrike==='function'
          ? await creditBeatStrike(r.uid,r.id,r.score) : 'guest';
      }catch(err){
        console.warn('Accredito Beat Strike non confermato',err);
        status='failed';
      }
      r.pending=false;
      r.saved=status==='saved';
      frame.contentWindow?.postMessage({type:'beat-strike:credit',id:r.id,status},location.origin);
    }
    function receive({source,origin,data}) {
      if (source !== frame.contentWindow || origin !== location.origin || !data) return;
      if (data.type === 'beat-strike:ready') {
        ready = true;
        back.remove();
        frame.focus();
      } else if (data.type === 'beat-strike:close') {
        modal.close();
      } else if (ready && data.type === 'beat-strike:start') {
        if(typeof data.id!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.id) || seen.has(data.id))return;
        seen.add(data.id);
        round={id:data.id,uid:typeof beatStrikeAccount==='function'?beatStrikeAccount():null};
      } else if (ready && round && data.id===round.id) {
        if(data.type==='beat-strike:retry'){void credit(round);return;}
        if(data.type!=='beat-strike:result' || round.score!==undefined)return;
        const {score,combo,accuracy} = data;
        if (![score,combo,accuracy].every(n=>Number.isSafeInteger(n) && n>=0) ||
          accuracy>100 || score>1800000 || combo>4500 || score%5!==0) return;
        round.score=score;
        void credit(round);
        if (typeof recordNightEvent === 'function') recordNightEvent('beat_strike_result',{
          game:'beat-strike',gameLabel:'Beat Strike',
          title:'Beat Strike · '+score.toLocaleString('it-IT')+' punti',
          detail:'Combo massima '+combo+' · Precisione '+accuracy+'%',
          weight:Math.round(accuracy/3),
        });
        if (typeof updateFinishNightButton === 'function') updateFinishNightButton();
      }
    }
    function leave() { modal.close(); }
    window.addEventListener('message',receive);
    window.addEventListener('popstate',leave);
    modal.oncancel = e => {
      if (!ready) return;
      e.preventDefault();
      frame.contentWindow.postMessage({type:'beat-strike:escape'},location.origin);
    };
    modal.onclose = () => {
      window.removeEventListener('message',receive);
      window.removeEventListener('popstate',leave);
      document.body.style.overflow = prevOverflow;
      modal.remove();
      launch.focus({preventScroll:true});
    };
    document.body.append(modal);
    modal.showModal();
  });
})();
