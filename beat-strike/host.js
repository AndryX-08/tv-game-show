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
    function receive({source,origin,data}) {
      if (source !== frame.contentWindow || origin !== location.origin || !data) return;
      if (data.type === 'beat-strike:ready') {
        ready = true;
        back.remove();
        frame.focus();
      } else if (data.type === 'beat-strike:close') {
        modal.close();
      } else if (data.type === 'beat-strike:result' && ready && typeof recordNightEvent === 'function') {
        const {score,combo,accuracy} = data;
        if (![score,combo,accuracy].every(n=>Number.isSafeInteger(n) && n>=0) || accuracy>100) return;
        // Keep arcade scores local and independent of the Firebase leaderboard.
        recordNightEvent('beat_strike_result',{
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
