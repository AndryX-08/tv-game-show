// The same-origin game runs inside the existing lobby. Keep the account
// captured at start, and reuse TVGN's atomic score event on every retry.
(() => {
  const button=document.getElementById('drum-launch');
  const dialog=document.getElementById('drum-dialog');
  if(!button || !dialog)return;
  let frame,previous,round;
  window.drumStageHost={
    close(){dialog.close();},
    tracks(){
      if(typeof SARABANDA_TRACKS==='undefined')return [];
      return SARABANDA_TRACKS.map(({title,artist,src})=>({title,artist,src}));
    },
    start(){
      if(!dialog.open)return null;
      round={id:crypto.randomUUID(),uid:typeof beatStrikeAccount==='function'?beatStrikeAccount():null};
      return round.id;
    },
    async finish(id,score,combo,accuracy){
      const r=round;
      if(!r || r.id!==id || !dialog.open)return 'failed';
      if(r.saved)return 'saved';
      if(r.pending)return r.pending;
      if(![score,combo,accuracy].every(n=>Number.isSafeInteger(n)&&n>=0) ||
         score>1800000 || score%5 || combo>4500 || accuracy>100)return 'failed';
      if(r.score!==undefined && r.score!==score)return 'failed';
      if(r.score===undefined){
        r.score=score;
        if(typeof recordNightEvent==='function')recordNightEvent('drum_stage_result',{
          game:'drum-stage',gameLabel:'Drum Stage',title:'Drum Stage · '+score.toLocaleString('it-IT')+' punti',
          detail:'Combo massima '+combo+' · Precisione '+accuracy+'%',weight:Math.round(accuracy/3)
        });
        if(typeof updateFinishNightButton==='function')updateFinishNightButton();
      }
      if(!r.uid || r.uid!==beatStrikeAccount())return 'guest';
      r.pending=(async()=>{
        try{
          const player=players.find(p=>p.uid===r.uid);
          const target=player||{uid:r.uid,name:getProfileDisplayName(currentUserProfile||{},currentUser)};
          const created=await savePlayerScoreOnline(target,score,'drum-stage',r.id);
          if(created===undefined)return 'guest';
          r.saved=true;
          if(created && player && r.uid===beatStrikeAccount()){
            player.score+=score;
            renderHomeLeaderboard();
          }
          return 'saved';
        }catch{return 'failed';}
      })();
      try{return await r.pending;}finally{r.pending=null;}
    }
  };
  button.onclick=()=>{
    if(dialog.open)return;
    frame=document.createElement('iframe');
    frame.title='Drum Stage';
    frame.allow="hid 'self'; fullscreen 'self'; autoplay 'self'";
    frame.style.cssText='display:block;width:100%;height:100%;border:0';
    frame.src='drum-stage.html?duel=1';
    previous=document.body.style.overflow;
    document.body.style.overflow='hidden';
    dialog.append(frame);
    dialog.showModal();
    frame.focus();
  };
  dialog.onclose=()=>{
    frame.remove();round=null;
    document.body.style.overflow=previous;
    button.focus({preventScroll:true});
  };
  window.addEventListener('popstate',()=>{if(dialog.open)dialog.close();});
})();
