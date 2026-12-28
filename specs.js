import videoLimits from './video-limits.json' with {type:'json'}

// Only output settings. Never copy prompts, lyrics, reference media, task IDs or credentials.
const fields = {
  image: ['size','n','quality','resolution','background','raw','stylize','chaos','weird','tile','layer_decomposition'],
  video: ['duration','ratio','resolution','audio','generate_audio','watermark'],
  audio: ['mode','max_mode','instrumental','voice','style'],
}
const flags = new Set(['raw','tile','layer_decomposition','audio','generate_audio','watermark','max_mode','instrumental'])
const numbers = new Set(['duration','n','stylize','chaos','weird'])
const mjOnly = ['raw','stylize','chaos','weird','tile']
export function creationSpecOf(value,kind) {
  const keys = fields[kind] || Object.values(fields).flat()
  return Object.fromEntries(keys.filter(k => {
    const v=value?.[k]
    if (flags.has(k)) return typeof v==='boolean'
    if (numbers.has(k)) return Number.isInteger(v)
    return typeof v==='string' && v.trim().length>0 && v.length<=1000 && !/^(https?:|data:)/i.test(v)
  }).map(k=>[k,value[k]]))
}
export function lastSpecKey(project,kind,provider,model) { return JSON.stringify([project,kind,provider,model]) }

function imageDefaults(model) {
  const size=model.startsWith('mj-')?'16:9':model==='seedream-5.5'?'auto':model.endsWith('-special')?'2K':'1024x1024'
  return {size,n:1}
}
export function isUpscaleModel(model) { return Boolean(videoLimits[model]?.upscale) }
function videoDefaults(model,args={}) {
  const limits=videoLimits[model]
  if (!limits) return {}
  if (limits.upscale) return {resolution:limits.resolution}
  const fusion=limits.fusionDuration!==undefined && Array.isArray(args.images) && args.images.length>0
  return {duration:fusion?limits.fusionDuration:limits.duration,resolution:limits.resolution,...(limits.ratio!==undefined?{ratio:limits.ratio}:{}),...(limits.audioField==='audio'?{audio:true}:{})}
}
function audioField(model) {
  return videoLimits[model]?.audioField || ''
}
function incompatible(kind,model,spec,args={}) {
  const errors={}
  const reject=(field,detail='不支持')=>{ if(Object.hasOwn(spec,field)) errors[field]=detail }
  if(kind==='image') {
    const mj=model.startsWith('mj-'), gpt=model.startsWith('gpt-image-')
    if(spec.n<1||spec.n>(gpt?4:1)) reject('n',gpt?'1–4':'仅 1 张')
    if(!mj) for(const k of mjOnly) reject(k)
    if(mj && !/^\d+:\d+$/.test(spec.size)) reject('size','需要宽高比，如 16:9')
    if(gpt && /^\d+:\d+$/.test(spec.size)) reject('size','需要像素尺寸')
    if(!(gpt?['low','medium','high']:mj?['0.25','0.5','1','2']:[]).includes(spec.quality)) reject('quality')
    if(model!=='gemini-nano-banana-3') reject('background')
    if(model!=='seedream-5.5') { reject('resolution'); reject('layer_decomposition') }
    else if(!['1K','1.5K','2K'].includes(spec.resolution)) reject('resolution','1K / 1.5K / 2K')
  } else if(kind==='video') {
    const limits=videoLimits[model]
    if(limits?.upscale) {
      for(const k of ['duration','ratio','audio','generate_audio','watermark']) reject(k)
      if(!limits.resolutions.includes(spec.resolution)) reject('resolution',limits.resolutions.join(' / '))
      return errors
    }
    if(limits) {
      const {min,max,allowed,resolutions,maxDurationByResolution,fusionDuration,ratios}=limits
      const fusion=fusionDuration!==undefined && Array.isArray(args.images) && args.images.length>0
      if(!resolutions.includes(spec.resolution)) reject('resolution',resolutions.join(' / '))
      else if(spec.duration!==undefined) {
        if(fusion) {
          if(spec.duration!==fusionDuration) reject('duration',`${fusionDuration} 秒（images 参考图融合固定时长）`)
        } else if(spec.duration===-1) {
          if(!limits.allowsAutoDuration) reject('duration','不支持自动时长 -1')
        } else if(spec.duration<min || spec.duration>max || (allowed && !allowed.includes(spec.duration))) {
          reject('duration',`${allowed?.join(' / ') || `${min}–${max}`} 秒`)
        } else {
          const maxBy=maxDurationByResolution?.[spec.resolution]
          if(maxBy!==undefined && spec.duration>maxBy) reject('duration',`${spec.resolution} 下最长 ${maxBy} 秒`)
        }
      }
      if(Array.isArray(ratios) && spec.ratio!==undefined && !ratios.includes(spec.ratio)) reject('ratio',ratios.join(' / '))
    }
    if(!audioField(model)) {reject('audio');reject('generate_audio')}
    if(limits?.audioMustBeTrue && spec.audio===false) reject('audio','不能关闭音效')
    if(!limits?.supportsWatermark) reject('watermark')
  } else if(!['simple','custom'].includes(spec.mode)) reject('mode','simple / custom')
  return errors
}

export function resolveSpec(config,project,kind,provider,model,options) {
  const candidates=Object.values(config.lastSpecs.get()).filter(s=>s.project===project && s.provider===provider && s.kind===kind && isUpscaleModel(s.model)===isUpscaleModel(model))
  const previous=candidates.sort((a,b)=>b.updatedAt-a.updatedAt)[0]
  const inherited=creationSpecOf(previous?.spec,kind)
  const explicit={...options}
  const errors={}
  if(kind==='image' && previous && previous.model!==model && model.startsWith('mj-') && /^\d+x\d+$/.test(inherited.size)) {
    const [w,h]=inherited.size.split('x').map(Number)
    const gcd=(a,b)=>b?gcd(b,a%b):a
    if(w>0 && h>0 && Number.isSafeInteger(w) && Number.isSafeInteger(h)) {
      const d=gcd(w,h)
      inherited.size=`${w/d}:${h/d}`
    }
  }
  if(kind==='video') {
    if(Object.hasOwn(explicit,'seconds')) {
      if(Object.hasOwn(explicit,'duration') && explicit.seconds!==explicit.duration) errors.duration='seconds 与 duration 不一致'
      explicit.duration=explicit.seconds; delete explicit.seconds
    }
    const target=audioField(model) || 'audio', alias=target==='audio'?'generate_audio':'audio'
    for(const obj of [inherited,explicit]) if(Object.hasOwn(obj,alias)) {
      if(Object.hasOwn(obj,target) && obj[alias]!==obj[target]) errors[target]='音轨开关冲突'
      obj[target]=obj[alias]; delete obj[alias]
    }
    if(isUpscaleModel(model)||isUpscaleModel(previous?.model)) for(const k of Object.keys(inherited)) delete inherited[k]
  }
  if(kind==='audio' && explicit.lyrics && !explicit.mode) explicit.mode='custom'
  for(const k of fields[kind]) if(Object.hasOwn(explicit,k)) {
    delete inherited[k]
    if(explicit[k]===null) delete explicit[k]
    else if(!Object.hasOwn(creationSpecOf(explicit,kind),k)) errors[k]='格式无效'
  }
  if(kind==='video' && videoLimits[model]?.fusionDuration!==undefined && Array.isArray(explicit.images) && explicit.images.length>0) {
    // 参考图融合固定时长；不带图片的旧运行规格不能继续沿用到融合请求。
    delete inherited.duration
  }
  const defaults=kind==='image'?imageDefaults(model):kind==='video'?videoDefaults(model,explicit):{mode:'simple',max_mode:false}
  const args={...defaults,...inherited,...explicit}
  if(kind==='audio' && args.mode==='simple') { delete inherited.style; delete args.style }
  if(kind==='video' && videoLimits[model] && typeof args.resolution==='string') {
    args.resolution=videoLimits[model].resolutions.find(r=>r.toLowerCase()===args.resolution.toLowerCase()) || args.resolution
  }
  const spec=creationSpecOf(args,kind)
  Object.assign(errors,incompatible(kind,model,spec,args))
  const used=Object.keys(inherited).length>0
  return {args,errors,spec,inherited:used,sourceTaskId:used?previous.sourceTaskId:'',specUpdatedAt:used?previous.updatedAt:0}
}
