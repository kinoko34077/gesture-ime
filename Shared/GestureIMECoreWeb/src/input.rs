//! Stateful Web binding to the existing platform runtime. No gesture or
//! conditional semantics are duplicated here. The old trace API is unchanged.
use gesture_ime_core::{FfiPoint,FfiSize,FfiProfileV3BoardSurface,FfiProfileV3SessionSnapshot,
    ProfileV3PlatformRuntime,ProfileV3PlatformSession};
use serde_json::{Value,json};
use std::{collections::HashMap,sync::Arc};
use wasm_bindgen::prelude::*;

struct Contact {
    session: Arc<ProfileV3PlatformSession>,
    last_ms: i64,
    dispatch_count: usize,
}

fn error(message: impl ToString)->JsValue { JsValue::from_str(&message.to_string()) }
fn time(value:f64)->Result<i64,JsValue>{
    if !value.is_finite() || !(0.0..=1_000_000_000_000.0).contains(&value) {
        return Err(error("invalid event time"));
    }
    Ok(value.round() as i64)
}
fn surface_json(s:&FfiProfileV3BoardSurface)->Value{
    json!({"layerId":s.layer_id,"boardId":s.board_id,"entries":s.entries.iter().map(|e|json!({
        "id":e.id,"text":e.text,"accessibilityLabel":e.accessibility_label,
        "rect":{"x":e.rect.x,"y":e.rect.y,"width":e.rect.width,"height":e.rect.height},
        "guides":e.guides.iter().map(|g|json!({"targetEntryId":g.target_entry_id,
            "centerX":g.center_x,"centerY":g.center_y,"label":g.label,"overridden":g.overridden})).collect::<Vec<_>>()
    })).collect::<Vec<_>>()})
}
fn snapshot_json(s:&FfiProfileV3SessionSnapshot,contact:&mut Contact)->String{
    let delta=s.runtime_dispatches.iter().skip(contact.dispatch_count).map(|d|json!({
        "kind":format!("{:?}",d.kind),"actionID":d.action_id,
        "arguments":d.arguments_json.as_ref().and_then(|x|serde_json::from_str::<Value>(x).ok()),
        "tableId":d.table_id,"matchedSource":d.matched_source,"replacement":d.replacement
    })).collect::<Vec<_>>();
    contact.dispatch_count=s.runtime_dispatches.len();
    json!({"terminal":s.terminal.map(|v|format!("{v:?}")),"boardId":s.current_board_id,
        "persistentBoardId":s.persistent_board_id,"stageDepth":s.stage_depth,
        "candidateEntryId":s.candidate_entry_id,"currentEndpointEntryId":s.current_endpoint_entry_id,
        "committedEntryIds":s.committed_entry_ids,"rollbackCount":s.rollback_count,
        "anchor":{"x":s.anchor.x,"y":s.anchor.y},"visualOrigin":{"x":s.visual_origin.x,"y":s.visual_origin.y},
        "surface":surface_json(&s.surface),"dispatches":delta,"atMs":contact.last_ms}).to_string()
}

#[wasm_bindgen]
pub struct WebInputRuntime {
    runtime:Arc<ProfileV3PlatformRuntime>,
    contacts:HashMap<u32,Contact>,
}
#[wasm_bindgen]
impl WebInputRuntime {
    #[wasm_bindgen(constructor)]
    pub fn new(profile_json:String)->Result<WebInputRuntime,JsValue>{
        Ok(Self{runtime:ProfileV3PlatformRuntime::new(profile_json).map_err(error)?,contacts:HashMap::new()})
    }
    pub fn context(&self,composition:String,conversion_active:bool,has_candidates:bool)->Result<(),JsValue>{
        self.runtime.update_semantic_context(composition,conversion_active,has_candidates).map_err(error)
    }
    pub fn surface(&self)->Result<String,JsValue>{
        Ok(surface_json(&self.runtime.direct_surface().map_err(error)?).to_string())
    }
    pub fn layer(&mut self,operation:&str,layer:String)->Result<String,JsValue>{
        if !self.contacts.is_empty(){return Err(error("layer change during active contact"));}
        let s=match operation{
            "set"=>self.runtime.set_layer(layer),
            "push"=>self.runtime.push_layer(layer),
            "pop"=>self.runtime.pop_layer(),
            _=>return Err(error("unknown layer operation"))
        }.map_err(error)?;
        Ok(surface_json(&s).to_string())
    }
    pub fn begin(&mut self,id:u32,entry:String,width:f64,height:f64)->Result<String,JsValue>{
        if self.contacts.len()>=32||self.contacts.contains_key(&id)||!width.is_finite()||!height.is_finite()||width<=0.0||height<=0.0{
            return Err(error("invalid or duplicate contact"));
        }
        let session=self.runtime.begin_session(entry,FfiSize{width,height},FfiPoint{x:0.0,y:0.0},0).map_err(error)?;
        let s=session.snapshot().map_err(error)?;
        let mut c=Contact{session,last_ms:0,dispatch_count:0};
        let out=snapshot_json(&s,&mut c);self.contacts.insert(id,c);Ok(out)
    }
    pub fn event(&mut self,id:u32,kind:&str,x:f64,y:f64,at_ms:f64)->Result<String,JsValue>{
        let ms=time(at_ms)?;
        let c=self.contacts.get_mut(&id).ok_or_else(||error("unknown contact"))?;
        if ms<c.last_ms||!x.is_finite()||!y.is_finite(){return Err(error("invalid event order or coordinate"));}
        // Bound each advancement to prevent one synthetic event from dispatching
        // an unbounded number of hold repeats. Normal host ticks are 50 ms.
        if ms-c.last_ms>60_000{return Err(error("event time gap exceeds 60 seconds"));}
        let s=match kind{
            "move"=>c.session.move_to(FfiPoint{x,y},Some(ms)),
            "advance"=>c.session.advance_time(ms),
            "up"=>c.session.touch_up(Some(ms)),
            "cancel"=>c.session.cancel(Some(ms)),
            _=>return Err(error("unknown event"))
        }.map_err(error)?;
        c.last_ms=ms;
        let out=snapshot_json(&s,c);
        if s.terminal.is_some(){self.contacts.remove(&id);}
        Ok(out)
    }
    pub fn abandon(&mut self,id:u32){self.contacts.remove(&id);}
}
