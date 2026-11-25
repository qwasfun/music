import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {Timer,X} from 'lucide-react';
import {formatTime} from '../shared/contracts';
import {player} from './player';

function RemainingTime({deadline}:{deadline:number}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const interval=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(interval);
  },[]);
  return <span role="timer">剩余 {formatTime(Math.max(0,Math.ceil((deadline-now)/1000)))}</span>;
}

export function SleepTimerControl({hasTrack}:{hasTrack:boolean}){
  const timer=useSyncExternalStore(player.subscribe,player.sleepTimerSnapshot);
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{
    if(open)dialog.current?.showModal();
  },[open]);

  function start(minutes:number){
    player.setSleepCountdown(minutes);
    dialog.current?.close();
  }

  const label=timer?'定时停止，已开启':'定时停止';
  return <>
    <button className={`icon-button ${timer?'enabled':''}`} aria-label={label} title={label}
      aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}><Timer size={20}/></button>
    {open&&<dialog ref={dialog} className="modal sleep-timer-dialog" role="dialog" aria-labelledby={titleId}
      onClose={()=>setOpen(false)} onClick={event=>{if(event.target===dialog.current){
        const rect=dialog.current.getBoundingClientRect();
        if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.current.close();
      }}}>
      <div className="modal-heading"><h2 id={titleId}>定时停止</h2>
        <button className="icon-button" aria-label="关闭定时设置" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      </div>
      {timer&&<div className="sleep-timer-status">
        {timer.mode==='countdown'?<RemainingTime deadline={timer.deadline}/>:<span>本首播完后暂停</span>}
        <button className="text-button" onClick={()=>{player.cancelSleepTimer();dialog.current?.close();}}>取消定时</button>
      </div>}
      <div className="sleep-timer-presets">{[15,30,45,60].map(minutes=>
        <button key={minutes} className="button secondary compact" onClick={()=>start(minutes)}>{minutes} 分钟</button>
      )}</div>
      <form className="sleep-timer-custom" onSubmit={event=>{
        event.preventDefault();
        const input=event.currentTarget.elements.namedItem('minutes') as HTMLInputElement;
        start(input.valueAsNumber);
      }}>
        <label className="form-field">自定义时长（分钟）
          <input name="minutes" type="number" inputMode="numeric" min="1" max="240" step="1" placeholder="1–240" required/>
        </label>
        <button type="submit" className="button primary compact">开始定时</button>
      </form>
      <button className="button secondary sleep-timer-track" disabled={!hasTrack}
        onClick={()=>{player.stopAfterTrack();dialog.current?.close();}}>本首播完后暂停</button>
    </dialog>}
  </>;
}
