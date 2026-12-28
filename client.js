// Pure draft operations. IDs from the original single-provider version belong to Senjix.
function creationCatalog() {
  const kinds = ['image', 'video', 'audio']
  const official = 'https://senjix.cloud'
  const pricing = `${official}/api/pricing`
  const builtIn = {displayName: '深极云算', apiURL: official, apiKeyRef: '', enabled: true, adapter: 'senjix', models: []}
  const proofFields = ['runVerifiedAt','runVerifiedEvidence','runVerifiedProvider','runVerifiedKind','runVerifiedModel','runVerifiedAPIURL','runVerifiedAdapter','runVerifiedKeyRef']
  const names = new Map([
    ['gpt-image-2','GPT Image 2'], ['gpt-image-2.6','GPT Image 2.6'], ['mj-v8.2','Midjourney V8.2'],
    ['gemini-nano-banana-3','Gemini Nano Banana 3'], ['doubao-seedream-5-0-pro','Doubao Seedream 5.0 Pro'],
    ['seedream-5.5','Seedream 5.5'], ['seedance-2.6','Seedance 2.6'], ['seedance-2.6-flash','Seedance 2.6 Flash'],
    ['seedance-2.5','Seedance 2.5'], ['wan3.0-per-call','Wan 3.0 Per Call'], ['kling-4.5','Kling 4.5'],
    ['pixverse-v7','PixVerse V7'], ['gemini-omni-1.2-flash','Gemini Omni 1.2 Flash'], ['suno-v6-music','Suno v6 Music'],
  ])
  const ref = (provider, id) => provider === 'senjix' ? id : `${provider}::${id}`
  function manualURL(raw) {
    const input=String(raw || '').trim()
    let url
    try { url=new URL(input) } catch { throw Error('badURL') }
    if (!/^https:\/\//i.test(input) || url.protocol!=='https:' || url.username || url.password || /[?#\\\s]/.test(input)) throw Error('badURL')
    return url.href
  }
  function endpoint(raw) {
    const base = manualURL(raw).replace(/\/+$/, '')
    return base.endsWith('/models') ? base : `${base}/models`
  }
  function cardFor(m, summary, source) {
    if (!summary || !source) return {}
    const input = m.priceCard && typeof m.priceCard === 'object' && !Array.isArray(m.priceCard) ? m.priceCard : {}
    const details = (Array.isArray(input.details) ? input.details : []).flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const label = typeof item.label === 'string' ? item.label.trim() : ''
      const value = typeof item.value === 'string' ? item.value.trim() : ''
      return value ? [{ label, value }] : []
    }).slice(0, 64)
    const notes = (Array.isArray(input.notes) ? input.notes : [])
      .filter(note => typeof note === 'string' && note.trim()).map(note => note.trim()).slice(0, 8)
    return { version: 1, summary, kind: typeof input.kind === 'string' && input.kind ? input.kind : 'listed', details, notes }
  }
  function providers(value) {
    const saved = value.providers || {}
    const defaults = {...builtIn, models: []}
    if (!saved.senjix) {
      for (const p of Object.values(value.projects || {})) for (const kind of kinds) {
        const id = p[kind]
        if (!id || id.includes('::') || defaults.models.some(m => m.id === id)) continue
        defaults.models.push({id, kind, name:names.get(id) || id, enabled:true})
      }
    }
    return Object.entries({senjix:defaults, ...saved}).map(([id, p]) => {
      const adapter = p.adapter || (id === 'senjix' ? 'senjix' : '')
      const generationCapable = id === 'senjix' || Boolean(adapter)
      return {...p, id, adapter, models:(p.models || []).map(m => {
      const priceKey = id === 'senjix' ? `${m.kind}:${m.id}` : `${id}:${m.kind}:${m.id}`
      const latest = value.prices?.[priceKey]
      const name = id === 'senjix' && (!m.name || m.name === m.id) ? names.get(m.id) || m.id : m.name || m.id
      let priceText = typeof m.priceText === 'string' ? m.priceText.trim() : ''
      let priceSource = priceText && typeof m.priceSource === 'string' ? m.priceSource.trim() : ''
      let updatedAt = Number.isFinite(m.updatedAt) ? m.updatedAt : 0
      let priceCard = cardFor(m, priceText, priceSource)
      // Actual request quotes are Host-written and provider+model keyed. They win
      // only for the same model and same public source, and only while newer.
      const quote = !m.missing && priceText && priceSource && latest?.source === priceSource
        && typeof latest.text === 'string' && latest.text.trim()
        && latest.updatedAt > Math.max(p.syncedAt || 0,m.updatedAt || 0)
      if (quote) {
        priceText = latest.text.trim()
        updatedAt = latest.updatedAt
        priceCard = {...priceCard, version:1, summary:priceText, kind:'quote', details:[]}
      }
      if (!priceText || !priceSource) { priceText=''; priceSource=''; priceCard={} }
      const priceState = m.missing ? 'missing' : priceText ? (quote ? 'quote' : (m.priceState || 'priced'))
        : (m.priceState || 'unsynced')
       // 官网核对状态只信服务端经过登记处核发的值，客户端不维护第二份白名单。
       const verification = m.verification === 'verified' ? 'verified' : 'unverified'
       // The green check is a Creation Center property, separate from the model
       // name and from official-API verification. It appears only while the
       // Host-stamped proof still names this exact request identity.
       const runVerified = Number.isFinite(m.runVerifiedAt) && m.runVerifiedAt > 0
         && typeof m.runVerifiedEvidence === 'string' && m.runVerifiedEvidence.length > 0
         && m.runVerifiedProvider === id && m.runVerifiedKind === m.kind && m.runVerifiedModel === m.id
         && m.runVerifiedAPIURL === (p.apiURL || '') && m.runVerifiedAdapter === adapter
         && m.runVerifiedKeyRef === (p.apiKeyRef || '')
       return {...m, name, priceText, priceSource, updatedAt, priceCard, priceState,
         description: typeof m.description === 'string' ? m.description : '',
         verification, runVerified, catalogOnly:!generationCapable || !!m.catalogOnly}
      })}
    })
  }
  function merge(rows, previous, source, now) {
    const old = new Map(previous.map(m => [m.id, m]))
    const next = []
    const seen = new Set()
    for (const row of rows) {
      if (!row.id || seen.has(row.id)) continue
      // DSH forwards only id/name over the media discovery RPC. Host adapters
      // append normalized annotations in a versioned final line; remove that
      // transport envelope before parsing/rendering, while older rows and the
      // direct Host API without it keep working.
      const rawName = typeof row.name === 'string' ? row.name : ''
      const marker = '\n~cc-annotations-v1:'
      const markerAt = rawName.lastIndexOf(marker)
      let annotations = {}
      if (markerAt >= 0) {
        try {
          const parsed = JSON.parse(rawName.slice(markerAt + marker.length))
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) annotations = parsed
        } catch {}
      }
      const wireName = markerAt >= 0 ? rawName.slice(0, markerAt) : rawName
      const [heading, ...details] = wireName.split('\n')
      const match = /^(image|video|audio|unknown) · (.+)$/.exec(heading)
      if (!match) continue
      const before = old.get(row.id)
      const kind = match[1] === 'unknown' ? before?.kind || 'unknown' : match[1]
      const listed = details.find(d => /^\[.+\]$/.test(d))?.slice(1, -1) || ''
      const priceText = typeof row.priceText === 'string' && row.priceText.trim() ? row.priceText.trim() : listed
      const wireSource = typeof row.priceSource === 'string' && row.priceSource.trim()
        ? row.priceSource.trim()
        : (typeof annotations.priceSource === 'string' ? annotations.priceSource.trim() : '')
      const priceSource = priceText ? wireSource || source || '' : ''
      const wireCard = row.priceCard && typeof row.priceCard === 'object' ? row.priceCard
        : (annotations.priceCard && typeof annotations.priceCard === 'object' ? annotations.priceCard : null)
      const priceCard = priceText && priceSource ? cardFor({priceCard:wireCard}, priceText, priceSource) : {}
      const cloudName = source === pricing && match[2] === row.id ? names.get(row.id) || row.id : match[2]
      const proof = before && before.kind === kind ? Object.fromEntries(proofFields.map(k => [k, before[k]])) : {}
      const wireDescription = typeof row.description === 'string' ? row.description
        : (typeof annotations.description === 'string' ? annotations.description : '')
      next.push({...proof, id:row.id, name:before?.name && before.name !== row.id ? before.name : cloudName,
        kind, feature:before?.feature || '', enabled:before?.enabled === true && before.kind === kind,
         catalogOnly:details.includes('catalog-only'), missing:false, priceText, priceCard, priceState:priceText && priceSource ? 'priced' : 'absent',
         verification:row.verification || annotations.verification || before?.verification || 'unverified',
         verificationSource:row.verificationSource || annotations.verificationSource || before?.verificationSource || '',
         description:wireDescription || before?.description || '',
         priceSource, updatedAt:priceText && priceSource ? now : 0})
      seen.add(row.id)
    }
    if (!next.length) throw Error('empty_catalog')
    for (const m of previous) if (!seen.has(m.id)) next.push({...m, missing:true, priceText:'', priceSource:'', priceCard:{}, priceState:'missing', updatedAt:0})
    return next
  }
  function label(m) {
    const text=m.priceText?.replace(/^(?:图片生成|视频生成|音频生成)[：:]\s*(?:(?:image|request|base)[：:]\s*)?/,'')
    const price = !m.missing && m.priceSource && text && !text.includes('动态计价') ? ` [${text}]` : ''
    return `${m.name || m.id}${price}`
  }
  // Only generation-capable rows may enter project choices. Catalog-only rows are
  // useful for discovery, but selecting them guarantees a later Host rejection.
  const available = (p, m) => p.enabled !== false && m.enabled === true && !m.missing && !m.catalogOnly && kinds.includes(m.kind)
  function options(list, kind) {
    return list.flatMap(p => p.models.filter(m => m.kind === kind && available(p,m)).map(m => ({...m, manual:!!p.manual, provider:p.displayName || p.id, providerId:p.id, value:ref(p.id, m.id)})))
  }
  async function keyRef(id, url, model) {
    const scope=model ? JSON.stringify([manualURL(url),model.kind,model.id]) : endpoint(url)
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope))
    const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2,'0')).join('').toUpperCase()
    return `DSH_CC_${id.toUpperCase().replaceAll('-','_')}_${hex(new Uint8Array(hash,0,16))}_${hex(crypto.getRandomValues(new Uint8Array(16)))}`
  }
  function sourceOf(p) {
    if (p.id === 'senjix') return pricing
    try { return p.manual ? manualURL(p.apiURL) : endpoint(p.apiURL) } catch { return '' }
  }
  function filter(models, kind, query) {
    const needle = query.trim().toLowerCase()
    return models.filter(m => (kind === 'all' || (kind === 'chosen' ? m.enabled && !m.missing : kind === m.kind)) &&
      [m.id, m.name, m.feature, m.provider, m.priceText].some(v => v?.toLowerCase().includes(needle)))
  }
  function selectVisible(models, visible, checked) {
    const ids = new Set(visible.filter(m => !m.missing && kinds.includes(m.kind)).map(m => m.id))
    return models.map(m => ids.has(m.id) ? {...m, enabled:checked} : m)
  }
  function localInfo(rows) {
    const raw=rows?.[0]?.name || ''
    const marker='\n~cc-annotations-v1:'
    const at=raw.lastIndexOf(marker)
    const listed=at>=0 ? raw.slice(0,at) : raw
    const hit=/\nlocal:(HTTP \d{3}|network|timeout|invalid_catalog|empty_catalog):(\d+)$/.exec(listed)
    return hit ? {reason:hit[1],retryAt:Number(hit[2])} : null
  }
  function mergeLocal(rows,previous,now) {
    // Local registration isn't a cloud response. Preserve all saved rows and never
    // mark a different model missing just because pricing is offline.
    const known=new Set(previous.map(m=>m.id))
    const added=merge(rows,[],pricing,now).filter(m=>!known.has(m.id))
    return [...previous,...added]
  }
  function discoveryError(problem) {
    const msg=problem?.message || ''
    const http=/\bHTTP (\d{3})\b/.exec(msg)
    if (http) return Error(`${['401','403'].includes(http[1])?'auth ':''}HTTP ${http[1]}`)
    if (/key_required|invalid_key/.test(msg)) return Error('auth')
    if (/invalid_url/.test(msg)) return Error('badURL')
    if (/timeout/.test(msg)) return Error('network')
    if (/empty_catalog/.test(msg)) return Error('empty')
    if (/invalid_catalog/.test(msg)) return Error('badCatalog')
    if (/model_mismatch/.test(msg)) return Error('modelMismatch')
    if (/kind_mismatch/.test(msg)) return Error('kindMismatch')
    if (/manual_endpoint/.test(msg)) return Error('manualEndpoint')
    if (/no model discovery/.test(msg)) return Error('missingService')
    if (msg==='network') return Error('offline')
    return Error('fetchingFailed')
  }
  async function fetchDraft(ops, draft, inputKey) {
    if (draft.manual) throw Error('manualEndpoint')
    const source = sourceOf(draft)
    if (!source) throw Error('badURL')
    const apiKey = inputKey.trim()
    if (apiKey && (/[^\x21-\x7e]/.test(apiKey) || source.includes(apiKey))) throw Error('keyError')
    const request = draft.id === 'senjix' ? {provider:'senjix'} :
      {provider:draft.id, baseURL:draft.apiURL.trim(), ...(apiKey ? {apiKey} : {})}
    let answer
    try { answer=await ops.fetch(request) } catch(e) { throw discoveryError(e) }
    if (!answer?.ok) throw discoveryError(answer?.error)
    if (!Array.isArray(answer.value)) throw Error('badCatalog')
    if (!answer.value.length) throw Error('empty')
    const now = Date.now()
    const previous = draft.source === source ? draft.models : []
    const local = draft.id==='senjix' ? localInfo(answer.value) : null
    if (local) return {...draft,models:mergeLocal(answer.value,previous,now),local,source,needsFetch:false}
    const models = merge(answer.value, previous, source, now)
    return {...draft, models, source, syncedAt:now, needsFetch:false,local:null}
  }
  function editDraft(p) {
    return {...p, source:sourceOf(p), models:p.models.map(m => ({...m})), needsFetch:!sourceOf(p)}
  }
  function newManual(name='',apiURL='') {
    return {id:`provider-manual-${crypto.randomUUID()}`,manual:true,displayName:name,apiURL,enabled:true,
      models:[{id:'',name:'',feature:'',kind:'image',enabled:true,catalogOnly:true}]}
  }
  function sameManual(original,next) {
    const m=original?.models?.[0], n=next.models?.[0]
    return !!(original?.manual && m && n && sourceOf(original) && sourceOf(original)===sourceOf(next) && m.id===n.id.trim() && m.kind===n.kind)
  }
  function checkTarget(p) {
    const m=p?.models?.[0]
    if(!p?.manual || !m?.id || ['.','..'].includes(m.id)) return ''
    try {
      const base=new URL(manualURL(p.apiURL))
      return /^\/v\d+(?:beta\d*)?\/?$/.test(base.pathname) ? `${base.href.replace(/\/$/,'')}/models/${encodeURIComponent(m.id)}` : ''
    } catch { return '' }
  }
  async function checkManual(ops,provider) {
    const target=checkTarget(provider)
    if(!target) throw Error('manualEndpoint')
    const request={provider:provider.id,baseURL:provider.apiURL,api:'creation-manual-check'}
    let answer
    try { answer=await ops.fetch(request) } catch(e) { throw discoveryError(e) }
    if(!answer?.ok) throw discoveryError(answer?.error)
    if(answer.value?.length!==1 || answer.value[0]?.id!==provider.models[0].id) throw Error('modelMismatch')
    const [checked]=merge(answer.value,provider.models,target,Date.now())
    return checked
  }
  function manualRecord(draft,existing,key) {
    const m=draft.models?.[0]
    const id=m?.id?.trim()
    const url=manualURL(draft.apiURL)
    if (!/^provider-manual-[0-9a-f-]+$/.test(draft.id) || draft.models.length!==1 || !id || id.length>512 || /[\x00-\x1f\x7f]/.test(id) || !kinds.includes(m.kind)) throw Error('badModel')
    const name=m.name?.trim() || id
    const feature=m.feature?.trim() || ''
    const displayName=draft.displayName.trim() || new URL(url).host
    if (key && (/[^\x21-\x7e]/.test(key) || [url,draft.apiURL,id,name,feature,displayName].some(s=>s.includes(key)))) throw Error('keyError')
    const keep=sameManual(existing,draft) && existing.keyURL===url && existing.apiKeyRef
    if (!key && !keep) throw Error('needKey')
    const verified=keep && !key && m.priceSource && m.priceSource===checkTarget(draft)
    return {manual:true,displayName,apiURL:url,keyURL:url,apiKeyRef:keep || '',enabled:draft.enabled!==false,syncedAt:0,
      models:[{id,name,feature,kind:m.kind,enabled:m.enabled!==false,catalogOnly:true,missing:false,
        priceText:verified?m.priceText:'',priceSource:verified?m.priceSource:'',updatedAt:verified?m.updatedAt:0}]}
  }
  async function commitManual(ops,form,initial,draft,inputKey) {
    const snapshot=form.getSnapshot(), id=draft.id
    const previous=snapshot.value?.providers?.[id]
    if (!snapshot.writable || snapshot.status!=='ready') throw Error('readonly')
    if (!draft.manual || (previous && !previous.manual) || JSON.stringify(previous)!==JSON.stringify(initial.providers?.[id])) throw Error('conflict')
    const key=inputKey.trim()
    const record=manualRecord(draft,previous,key)
    const m=record.models[0]
    if (Object.entries(snapshot.value.providers || {}).some(([other,p])=>other!==id && p.manual && sourceOf(p)===record.apiURL &&
      p.models.some(row=>row.kind===m.kind && row.id===m.id))) throw Error('duplicateModel')
    if (key) {
      record.apiKeyRef=await keyRef(id,record.apiURL,m)
      let stored
      try { stored=await ops.store(record.apiKeyRef,key) } catch { throw Error('keyError') }
      if (!stored?.ok) throw Error('keyError')
    }
    const actions=[{op:'set',path:['providers',id],value:record}]
    if (previous && previous.models[0]?.id!==m.id) {
      const before=snapshot.value.favorites || []
      const after=before.filter(f=>f!==ref(id,previous.models[0]?.id))
      if(before.length!==after.length) actions.push({op:'set',path:['favorites'],value:after})
    }
    const ok=await form.mutate(actions,snapshot.revision)
    if (!ok) {
      if (key && form.getSnapshot().value?.providers?.[id]?.apiKeyRef!==record.apiKeyRef) await ops.remove(record.apiKeyRef).catch(()=>{})
      throw Error('conflict')
    }
    return record
  }
  async function commitDraft(ops, form, initial, draft, key, favorites) {
    const {id} = draft
    if (draft.manual || id.startsWith('provider-manual-')) throw Error('manualEndpoint')
    const officialRow = id === 'senjix'
    const source = sourceOf(draft)
    const displayName = draft.displayName.trim()
    const secret = key.trim()
    if (!displayName) throw Error('badName')
    if (!source) throw Error('badURL')
    if (draft.needsFetch || draft.source !== source) throw Error('refetch')
    if (secret && (officialRow || /[^\x21-\x7e]/.test(secret) || displayName.includes(secret) || source.includes(secret))) throw Error('keyError')
    const snapshot = form.getSnapshot()
    if (!snapshot.writable || snapshot.status !== 'ready') throw Error('readonly')
    if (JSON.stringify(snapshot.value.providers?.[id]) !== JSON.stringify(initial.providers?.[id])) throw Error('conflict')
    if (initial.providers?.[id] == null && id === 'senjix' && JSON.stringify(initial.projects) !== JSON.stringify(snapshot.value.projects)) throw Error('conflict')
    const existing = snapshot.value.providers?.[id]
    const same = existing && sourceOf({...existing,id}) === source
    // Never trust proof fields carried by an incoming draft. Start clean, then
    // restore a proof below only if this save leaves the API identity untouched.
    const cleanModels = draft.models.map(m => {
      const clean = {...m, enabled:m.enabled === true && kinds.includes(m.kind)}
      for (const field of proofFields) delete clean[field]
      return clean
    })
    const record = {displayName, enabled:draft.enabled !== false, adapter:draft.adapter || existing?.adapter || (officialRow ? 'senjix' : ''), apiURL:officialRow ? official : draft.apiURL.trim(),
      syncedAt:draft.syncedAt || 0, apiKeyRef:same ? existing.apiKeyRef || '' : '', keyURL:same ? existing.keyURL || '' : '',
      models:cleanModels}
    const opsList = [{op:'set',path:['providers',id],value:record}]
    const before = new Set(initial.favorites || [])
    const after = new Set(snapshot.value.favorites || [])
    let changed = false
    for (const m of draft.models) {
      const token = ref(id,m.id)
      if (before.has(token) === favorites.has(token)) continue
      changed = true
      if (favorites.has(token)) after.add(token); else after.delete(token)
    }
    if (changed) opsList.push({op:'set',path:['favorites'],value:[...after]})
    if (secret) {
      const newRef = await keyRef(id,record.apiURL)
      const response = await ops.store(newRef,secret)
      if (!response.ok) throw Error('keyError')
      record.apiKeyRef = newRef
      record.keyURL = source
    }
    if (existing && existing.apiURL === record.apiURL && (existing.apiKeyRef || '') === (record.apiKeyRef || '')
      && (existing.adapter || (officialRow ? 'senjix' : '')) === record.adapter) {
      record.models = record.models.map(m => {
        const before = existing.models?.find(old => old.kind === m.kind && old.id === m.id)
        const bound = before && Number.isFinite(before.runVerifiedAt) && before.runVerifiedAt > 0
          && before.runVerifiedProvider === id && before.runVerifiedKind === m.kind && before.runVerifiedModel === m.id
          && before.runVerifiedAPIURL === record.apiURL && before.runVerifiedAdapter === record.adapter
          && before.runVerifiedKeyRef === (record.apiKeyRef || '')
        return bound ? {...m, ...Object.fromEntries(proofFields.map(field => [field, before[field]]))} : m
      })
    }
    // A definite refusal can discard the unused, freshly allocated reference. A transport
    // error is ambiguous; never delete a key that may already be in active use.
    const ok = await form.mutate(opsList, snapshot.revision)
    if (!ok) {
      if (secret) await ops.remove(record.apiKeyRef).catch(() => {})
      throw Error('conflict')
    }
    return record
  }
  async function choose(form, project, kind, selected) {
    const s = form.getSnapshot()
    if (!s.writable || !project || !kinds.includes(kind)) return false
    if (selected && !options(providers(s.value),kind).some(m => m.value === selected)) return false
    return form.mutate([{op:'set',path:['projects',project,kind],value:selected}],s.revision)
  }
  function withPrices(list, live, pending = false) {
    if (!live) return pending ? list.map(p => ({...p,models:p.models.map(m =>
      !m.missing && !m.manual && !(m.priceText && m.priceSource) ? {...m,priceState:'loading'} : m)})) : list
    // `{time,index}` is the original single-provider shape. Current callers pass
    // one independently attributable seat per provider id.
    const seats = live.providers && !Array.isArray(live.providers) ? live.providers : {senjix: live}
    return list.map(p=>{
      const seat=seats[p.id]
      if (!seat || seat.error || !Number.isFinite(seat.time) || !(seat.index instanceof Map)) return p
      if (p.syncedAt>seat.time) return p
      return {...p,models:p.models.map(m=>{
        // A real quote newer than this public-catalog snapshot stays visible.
        if (m.updatedAt>seat.time) return m
        const row=seat.index.get(m.id)
        if (!row || row.kind!==m.kind) return {...m,missing:true,priceText:'',priceSource:'',priceCard:{},priceState:'missing'}
        // A successful refresh carrying no usable price annotation must never
        // erase a price already known from the saved catalog. This also makes a
        // transport/version mismatch degrade to the last good display instead of
        // telling the user that every previously priced model is unparseable.
        if (!(row.priceText && row.priceSource) && m.priceText && m.priceSource) {
          return {...m,missing:false,catalogOnly:row.catalogOnly,
            description:row.description || m.description || '',
            priceState:m.updatedAt>seat.time ? 'quote' : (m.priceState==='quote' ? 'priced' : (m.priceState || 'priced'))}
        }
        return {...m,missing:false,priceText:row.priceText||'',priceSource:row.priceSource||'',priceCard:row.priceCard||{},
          description:row.description||m.description||'',updatedAt:seat.time,catalogOnly:row.catalogOnly,
          priceState:row.priceText && row.priceSource ? 'priced' : 'absent'}
      })}
    })
  }
  async function publicRates(fetch, providerIds = [], now = Date.now) {
    // The configured provider id, not a client-side vendor list, selects the
    // normalized discovery result. New adapters become price-aware automatically.
    const entries = await Promise.all([...new Set(providerIds)].map(async provider => {
      try {
        const answer = await fetch({provider})
        if (!answer?.ok) throw Error('fetchingFailed')
        const local = localInfo(answer.value)
        if (local) return [provider, {error: true, local}]
        const time = now()
        const rows = merge(answer.value, [], '', time)
        return [provider, {time, index: new Map(rows.map(m => [m.id, m]))}]
      } catch { return [provider, {error: true}] }
    }))
    return {providers: Object.fromEntries(entries)}
  }
  return {kinds, official, pricing, ref, endpoint, providers, merge, label, available, options, keyRef,
    manualURL,newManual,sameManual,manualRecord,commitManual,checkTarget,checkManual,
    sourceOf, filter, selectVisible, editDraft, fetchDraft, commitDraft, choose, withPrices, localInfo, publicRates}
}

if (typeof window !== 'undefined') window.__ModuleLoader__.load({
  id: '@local/dsh-creation-center',
  factory(require) {
    const React = require('react')
    const {createElement:h, useState, useRef, useEffect, useSyncExternalStore} = React
    const catalog = creationCatalog()
    const NS = 'dsh-creation-center'
    const refs = {image:'SENJIX_IMAGE_API_KEY', video:'SENJIX_VIDEO_API_KEY', audio:'SENJIX_MUSIC_API_KEY'}
    const copy = {
      title:['创作中心（恶魔刀）','Creation Center (Devil Blade)'], short:['创作中心','Create'], master:['总开关','Master switch'],
      enabled:['已启用','Enabled'], disabled:['已停用','Disabled'],
      providers:['服务商','Providers'], add:['添加服务商','Add provider'], edit:['编辑','Edit'], remove:['移除','Remove'],
      confirmRemove:['确认移除此连接？项目原选择将标为不可用。','Remove connection? Existing selections will be unavailable.'],
      name:['服务商名称','Provider name'], url:['API 地址','API base URL'], secret:['API Key','API key'],
      shared:['沿用深极云算分项凭据','Shared Senjix credentials'], replace:['更新共用密钥','Update shared keys'],
      keySaved:['已保存 · 留空保持不变','Saved · leave blank to keep'], keyBlank:['未填写','Not set'],
      keyOptional:['仅在接口要求时填写','Optional for public endpoints'], newKey:['地址已变更，原密钥不会发送','Endpoint changed; saved key will not be sent'],
      save:['保存','Save'], cancel:['取消','Cancel'], saved:['已保存','Saved'], saving:['保存中…','Saving…'],
      models:['模型','Models'], get:['拉取云端模型','Fetch models'], refresh:['刷新模型和费用','Refresh models and rates'],
      lastSync:['上次同步','Last sync'], providerDetail:['每个服务商独立维护 API 地址、凭据引用和云端模型目录；项目只显示已启用的模型。','Each provider owns its endpoint, credential reference and cloud model catalog; projects only show enabled models.'],
      catalogDetail:['只读拉取候选；新模型默认不启用，勾选后才进入项目选择。','Discovery is read-only; new models stay disabled until selected.'],
      loading:['正在拉取…','Fetching…'], search:['搜索模型名称、ID 或备注','Search names, IDs or notes'],
      all:['全部','All'], image:['图片','Image'], video:['视频','Video'], audio:['音频','Audio'], unknown:['待分类','Unclassified'],
      empty:['暂无模型','No models'], noMatch:['没有匹配的模型','No matches'], chosen:['已选','Selected'], results:['项','models'],
       only:['仅目录','Catalog only'], apiVerified:['已核对官网 API','Official API checked'], apiUnverified:['未核对官网 API','Official API not checked'], runVerified:['已实际生产并获得结果','Actual result produced'], missing:['云端未返回','No longer listed'], off:['已停用','Disabled'],
      custom:['自定义','Custom'], native:['内置','Built-in'], choose:['选择类型','Select type'], selectAll:['全选当前结果','Select visible'],
      clear:['取消当前全选','Deselect visible'], conflict:['配置已变化，请取消并重新编辑。','Settings changed. Cancel and reopen the editor.'],
      failed:['保存失败，请检查设置写入权限。','Save failed. Check settings access.'], fetchingFailed:['拉取失败，请检查地址、网络和接口格式。','Fetch failed. Check the endpoint, network and response format.'],
      auth:['密钥无效或无权读取模型列表。','Invalid key or no catalog access.'], badURL:['请填写 HTTPS API 地址，不含账号、查询参数或密钥。','Use an HTTPS URL without login, query or key.'],
      badName:['请填写服务商名称。','Enter a provider name.'], keyError:['凭据未保存，请检查密钥和写入权限。','Credential not saved. Check the key and permissions.'],
      refetch:['连接已更改，请先重新拉取模型。','Fetch models again for this connection.'], unknownKey:['凭据状态未知','Credential status unknown'],
      unavailable:['不可用','Unavailable'], favorite:['收藏','Favorite'], history:['最近创作记录','Recent activity'],
      close:['收起','Close'], auto:['空（助手推荐）','None (assistant choice)'], pending:['正在读取设置…','Loading settings…'],
      readonly:['此配置只读','Settings are read-only'], network:['读取超时，请重试。','Timed out. Try again.'],
      notes:['特性备注','Notes'], status:['服务商启用状态','Provider enabled'], total:['共','Total'],
      providerGuide:['从服务商拉取模型，或手动添加单个模型。保存后在聊天框选择项目默认模型。','Fetch models from a provider or add one manually. Choose project defaults in chat after saving.'],
      customHint:['兼容 HTTPS /models。仅同步目录和费用，尚不支持该连接的生成请求。','HTTPS /models discovery only. Generation is not connected for this route.'],
      publicHint:['公开目录无需密钥。生成沿用下方分项凭据；其他 API 地址请另添加服务商。','The public catalog needs no key. Generation uses the shared keys below. Add a provider for another URL.'],
      keyChanged:['API 地址已变更，请为此地址重新填写密钥（公开目录可留空）。','Endpoint changed. Enter the key for this address, or leave it blank for a public catalog.'],
      resetHint:['当前连接使用旧版凭据，请重新填写一次以绑定地址。','Re-enter the legacy key once to bind it to this address.'],
      keyUpdate:['单独更新此项','Update this key'], keyDone:['已更新共用凭据','Shared key updated'],
      changed:['保存后应用到项目菜单','Save to apply to project menus'], onList:['已启用模型','Enabled models'],
      noModels:['到“设置 → 创作中心”勾选并保存模型。','Select and save models in Settings → Creation Center.'],
      samples:['已拉取','Fetched'], source:['费用来源','Rate source'], notSynced:['尚未同步','Not synced'],
      retry:['重试','Retry'], method:['连接方式','Connection'], pick:['项目模型','Project models'],
      noAccess:['无法读取设置，请重新打开本页。','Settings unavailable. Reopen this page.'],
      legacy:['旧地址与深极官方接口不符。请另建自定义服务商，勿将此连接当作深极使用。','This saved endpoint is not Senjix. Create a separate custom connection.'],
      onlyHint:['仅目录：可保存供参考，不能提交生成。','Catalog only: save for reference, not for generation.'],
      lastKnown:['更新失败，显示上次保存的目录。','Could not refresh; showing the saved catalog.'],
      unnamed:['未命名服务商 · 待配置','Unnamed provider · needs setup'],
      notReady:['正在读取项目…','Reading project…'],
      legacyKey:['请重新输入此连接的密钥，再拉取目录。','Re-enter the key for this connection, then fetch the catalog.'],
      local:['本地目录','Local catalog'], localNote:['正在显示本机工具支持的型号和已保存的条目；未更新云端报价。','Showing installed models and saved entries. Cloud rates were not refreshed.'],
      again:['可重试时间','Retry at'], badCatalog:['目录格式无法识别，请核对模型列表接口。','Unsupported catalog format. Check the model list endpoint.'],
      missingService:['模型发现服务尚未就绪，请重新打开设置。','Discovery service unavailable. Reopen settings.'],
      offline:['连接失败，请检查网络或服务商状态。','Connection failed. Check the network or provider.'],
      httpBusy:['服务商暂时不可用','Provider temporarily unavailable'], httpOther:['模型目录请求失败','Catalog request failed'],
      httpLimit:['服务商请求限流','Provider rate limit reached'], httpPath:['未找到模型目录，请检查 API 地址','Model listing not found. Check the API URL'],
      oldRate:['上次保存的费用，仅供参考','Last saved rate, for reference only'],
      priceMissing:['价格未同步 · 请刷新目录','Price not synced · Refresh catalog'],
      priceLoading:['正在自动读取公开价签…','Loading public price…'],
      priceNotListed:['当前目录未提供可解析的价格','Current catalog provides no parseable price'],
      priceManual:['手动配置未提供自动价签','Manual configuration has no automatic price'],
      modelDescription:['模型说明','Model description'],
      manual:['手动模型','Manual model'], addModel:['手动添加模型','Add model manually'], manualSaved:['已保存手动模型','Manual model saved'],
      modelId:['模型 ID（必填）','Model ID (required)'], display:['显示名称（选填）','Display name (optional)'],
      manualName:['服务商名称（选填）','Provider name (optional)'], manualUrl:['模型 API 地址（HTTPS）','Model API URL (HTTPS)'],
      manualKey:['专用 API Key','Dedicated API key'], kindLabel:['创作类型','Media type'],
      badModel:['请填写有效的真实模型 ID，并选择图片、视频或音频。','Enter the exact model ID and select an output type.'],
      duplicateModel:['此地址、类型和模型 ID 已存在，请编辑原条目。','That URL, type and model ID already exist. Edit the existing entry.'],
      needKey:['请填写此模型的专用 API Key。更换地址、类型或模型 ID 后须重新填写。','Enter a dedicated API key. A change to URL, type or ID requires a new key.'],
      manualEndpoint:['手动模型不依赖云端目录。','Manual models do not require discovery.'],
      manualHint:['独立保存，不要求支持 /models。请粘贴服务商提供的地址，密钥只填在专用栏。','Saved separately, without /models. Paste the provider URL; use the dedicated field for the key.'],
      manualLimit:['可按类型在项目中选择。未适配的接口仅保存配置，不会转发给深极。','Selectable by type. Unintegrated endpoints are configuration only and never forwarded to Senjix.'],
      manualRebind:['地址、类型或 ID 已更改，请重新填写密钥。','Endpoint, type or ID changed. Enter a new key.'],
      manualWarning:['此项独立保存，不会提交当前服务商的编辑草稿。','Saving this model does not submit the provider draft.'],
      manualRemove:['移除这条手动模型配置？已选择该模型的项目会保留不可用提示。','Remove this manual model? Existing project selections will remain unavailable.'],
      configurationOnly:['仅配置','Configuration only'], keyRequired:['填写此模型的 API Key','Enter the API key for this model'],
      modelOn:['加入项目可选列表','Include in project choices'], idHint:['按服务商原样填写，区分大小写','Exact case-sensitive ID'],
      manualExample:['留空时使用模型 ID','Defaults to model ID'],
      verify:['只读核验模型','Check model (GET)'], verified:['已返回相同模型 ID，未发起生成。','Matching model ID returned. No generation request was sent.'],
      modelMismatch:['接口未返回相同的模型 ID，请核对。','The endpoint did not return the same model ID.'],
      kindMismatch:['接口返回的类型与选择不符，请核对。','The model type does not match the selected type.'],
      checkHint:['可选：仅适用于支持单模型查询的版本根地址，例如 https://api.example.com/v1。完整生成地址可直接保存，不会自动请求。','Optional check for versioned API bases such as https://api.example.com/v1. Full generation URLs are saved without being queried.'],
    }
    const css = `
      .cc-root,.cc-dialog,.cc-trigger{color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.55;letter-spacing:0;min-width:0}
      .cc-root,.cc-root *,.cc-dialog,.cc-dialog *,.cc-trigger *{box-sizing:border-box}
      .cc-root{max-width:720px;width:100%;display:flex;flex-direction:column;gap:18px;padding-bottom:24px}
      .cc-root h2,.cc-dialog h2{font-size:16px;line-height:24px;font-weight:500;margin:0;overflow-wrap:anywhere}
      .cc-flex,.cc-line,.cc-trigger{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
      .cc-trigger{display:inline-flex;flex-wrap:nowrap;gap:4px;font-size:12px}
      .cc-line{justify-content:space-between}.cc-grow{flex:1;min-width:0;overflow-wrap:anywhere}
      .cc-stack{display:flex;flex-direction:column;gap:10px;min-width:0}.cc-muted{font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
      .cc-root .cc-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:12px 14px;background:var(--dsw-alias-bg-layer-1)}
      .cc-root .cc-card[data-open=true]{background:var(--dsw-alias-bg-layer-2)}
      .cc-btn,.cc-field,.cc-option,.cc-toggle{font:inherit;line-height:1.45;color:inherit;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:6px;padding:5px 10px;min-height:30px;cursor:pointer}
      .cc-btn:hover,.cc-option:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
      .cc-trigger .cc-btn{white-space:nowrap;min-height:26px;padding:3px 6px}
      .cc-toggle{position:relative;min-height:0;height:19px;width:34px;border:0;padding:0;background:var(--dsw-alias-state-idle-primary);border-radius:12px;flex:none}
      .cc-toggle:after{content:'';position:absolute;top:3px;left:3px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-bg-base)}
      .cc-toggle[aria-checked=true]:after{left:18px}.cc-toggle[aria-checked=true],.cc-btn.cc-save{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
      .cc-btn:disabled,.cc-toggle:disabled,.cc-field:disabled,.cc-option:disabled{opacity:.58;cursor:default}
      .cc-btn[aria-pressed=true],.cc-option[aria-pressed=true]{color:var(--dsw-alias-brand-primary);border-color:currentColor}
      .cc-field{width:100%;min-width:0;max-width:100%;cursor:text;height:34px}.cc-select{width:auto;cursor:pointer}
      .cc-fields{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}
      .cc-fields label{display:grid;min-width:0;gap:4px}.cc-root progress{width:100%;height:4px;accent-color:var(--dsw-alias-brand-primary)}
      .cc-model{display:flex;gap:10px;align-items:flex-start;min-width:0;padding:9px 1px;border-bottom:1px solid var(--dsw-alias-border-l1)}
      .cc-model input[type=checkbox]{flex:none;accent-color:var(--dsw-alias-brand-primary);margin-top:4px;width:15px;height:15px}
      .cc-list{min-width:0;max-height:min(40vh,400px);overflow:auto;overscroll-behavior:contain}
      .cc-text,.cc-option,.cc-muted{white-space:normal;overflow-wrap:anywhere;word-break:normal;min-width:0;max-width:100%;text-align:left}
      .cc-text{display:block;line-height:1.6}.cc-star{font-size:17px;color:var(--dsw-alias-label-secondary);width:30px;padding:0;border:0;background:transparent}
      .cc-run-verified{display:inline-flex;align-items:center;justify-content:center;flex:none;width:15px;height:15px;margin-inline-end:4px;vertical-align:-2px;color:var(--dsw-alias-state-success-primary,#16a34a)}
      .cc-run-verified svg{display:block;width:15px;height:15px}
      .cc-rate-details,.cc-rate-note{display:block;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;word-break:normal;text-align:left}
      .cc-rate-details{margin-top:2px}.cc-rate-note{margin-top:1px}
      .cc-star[aria-pressed=true]{color:var(--dsw-alias-state-warn-primary)}.cc-error{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
      .cc-rule{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}.cc-add{width:100%;min-height:36px;border-style:dashed}
      .cc-dialog{position:fixed;inset:0;margin:auto;padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-overlay);width:min(660px,calc(100vw - 24px));max-height:calc(100dvh - 32px);overflow:auto}
      .cc-dialog::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent)}
      .cc-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.cc-tabs button{overflow-wrap:anywhere;white-space:normal;padding-inline:4px}
      .cc-option{width:100%;display:block;padding:8px 10px}.cc-option+.cc-option{margin-top:5px}
      .cc-dialog button:focus-visible,.cc-root button:focus-visible,.cc-trigger button:focus-visible,.cc-field:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .cc-root .cc-tag,.cc-dialog .cc-tag{font-size:11px;line-height:18px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;padding:0 6px;color:var(--dsw-alias-label-secondary)}
      .cc-root .cc-title{font-size:14px;font-weight:550;line-height:22px;overflow-wrap:anywhere}
      .cc-root summary{cursor:pointer;overflow-wrap:anywhere}
      .cc-root .cc-editline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px}
      .cc-root .cc-editline input{flex:1 1 165px}.cc-root .cc-editline button{flex:none}
      .cc-root .cc-footer{display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
      .cc-root .cc-model:last-child{border:0}.cc-root .cc-model label{display:flex;gap:9px;min-width:0;cursor:pointer;flex:1;align-items:flex-start}
      .cc-root .cc-model .cc-select{max-width:100%;font-size:12px;padding:3px 6px;height:28px;min-height:28px}
      .cc-root .cc-filters{display:flex;gap:5px;flex-wrap:wrap}.cc-filters .cc-btn{padding:3px 9px;min-height:26px;font-size:12px}
      .cc-root .cc-cost,.cc-dialog .cc-cost{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
      .cc-root .cc-action{background:none;border:none;color:var(--dsw-alias-brand-primary);font-size:12px;cursor:pointer;padding:3px}
      .cc-root .cc-done{color:var(--dsw-alias-state-success-primary);font-size:12px}
      .cc-root .cc-list,.cc-dialog .cc-list{scrollbar-gutter:stable;padding:2px;max-height:min(38vh,360px)}
      .cc-root .cc-row{display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap}.cc-root .cc-row>.cc-grow{flex-basis:160px}
      .cc-dialog .cc-option{display:flex;gap:8px;align-items:flex-start}.cc-dialog .cc-option+.cc-option{margin-top:4px}
      .cc-dialog .cc-tabs button{text-align:center}.cc-dialog .cc-marker{flex:none;width:14px}
      .cc-dialog .cc-selected{padding:8px 10px;background:var(--dsw-alias-bg-layer-2);border-radius:6px;overflow-wrap:anywhere}
      .cc-stack .cc-muted:empty{display:none}.cc-root .cc-list .cc-model{flex-wrap:wrap}
      .cc-root .cc-model .cc-grow,.cc-dialog .cc-grow{display:block;min-width:0}
      .cc-root .cc-warn,.cc-dialog .cc-warn{font-size:12px;line-height:1.6;padding:8px 10px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border-inline-start:3px solid var(--dsw-alias-state-warn-primary);border-radius:4px;overflow-wrap:anywhere}
      .cc-root .cc-manual{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);padding:12px;border-radius:8px}
      .cc-root .cc-create{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr))}
      .cc-root .cc-manual label{display:grid;gap:4px;min-width:0}.cc-root .cc-manual .cc-tabs .cc-btn{font-size:13px;min-height:32px}
    `
    function useForm(form) {
      return useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot())
    }
    const button = (label, onClick, disabled, attrs={}) => h('button',{type:'button',className:'cc-btn',onClick,disabled,...attrs},label)
    const toggle = (label, checked, onClick, disabled) => button(null,onClick,disabled,{className:'cc-toggle',role:'switch','aria-label':label,'aria-checked':checked,title:label})
    const error = msg => msg && h('div',{role:'alert',className:'cc-error'},msg)
    const small = label => h('span',{className:'cc-muted'},label)
    const date = value => new Date(value).toLocaleString()
    function ModelName({m,t}) {
      const price = catalog.label(m).slice((m.name || m.id).length)
      const rate = price && m.priceCard && typeof m.priceCard === 'object' ? m.priceCard : {}
      const details = Array.isArray(rate.details) ? rate.details.filter(item => item && typeof item.value === 'string' && item.value.trim()) : []
      const notes = Array.isArray(rate.notes) ? rate.notes.filter(note => typeof note === 'string' && note.trim()) : []
      const description = typeof m.description === 'string' ? m.description.trim() : ''
      const priceStatus = price || m.missing ? ''
        : m.priceState === 'loading' ? t('priceLoading')
        : m.manual ? t('priceManual')
        : m.priceState === 'absent' || m.catalogOnly ? t('priceNotListed')
        : t('priceMissing')
      return h('span',{className:'cc-grow'},
        h('span',{className:'cc-text'},m.runVerified === true && h('span',{className:'cc-run-verified',role:'img','aria-label':t('runVerified'),title:t('runVerified')},
          h('svg',{viewBox:'0 0 16 16','aria-hidden':'true',focusable:'false'},h('path',{d:'M3 8.5l3 3L13 4.5',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round'}))),
          m.name || m.id,price && h('span',{className:'cc-cost',title:`${t('source')} · ${m.priceSource} · ${date(m.updatedAt)}`},price)),
        details.length > 0 && h('span',{className:'cc-rate-details'},details.map(item => `${item.label ? `${item.label}：` : ''}${item.value}`).join(' · ')),
        notes.map((note,index) => h('span',{className:'cc-rate-note',key:`price-note-${index}`},note)),
        description && h('span',{className:'cc-rate-note cc-model-description'},`${t('modelDescription')} · ${description}`),
        small([m.name && m.name !== m.id ? m.id : '',m.feature,priceStatus,m.verification === 'verified' ? t('apiVerified') : !m.manual && !m.catalogOnly ? t('apiUnverified') : '',m.missing ? t('missing') : m.manual ? t('configurationOnly') : m.catalogOnly ? t('only') : ''].filter(Boolean).join(' · ')))
    }
    function useWrite(form,t) {
      const [busy,setBusy]=useState(false)
      const [failure,setFailure]=useState('')
      async function write(field,value) {
        setBusy(true); setFailure('')
        try {
          if (!await form.set(field,value)) throw Error()
          return true
        } catch { setFailure(t('failed')); return false } finally { setBusy(false) }
      }
      return {busy,failure,write}
    }
    function safeMessage(e,t,fallback) {
      const code=/^(?:auth )?HTTP (\d{3})$/.exec(e?.message)?.[1]
      if(code) return `${t(code==='401'||code==='403'?'auth':code==='404'?'httpPath':code==='429'?'httpLimit':code.startsWith('5')?'httpBusy':'httpOther')} (HTTP ${code})`
      return t(['conflict','readonly','badName','badURL','refetch','keyError','auth','empty','network','offline','badCatalog','missingService','badModel','duplicateModel','needKey','manualEndpoint','modelMismatch','kindMismatch'].includes(e?.message) ? e.message : fallback)
    }
    function LocalNotice({info,t}) {
      if(!info) return null
      const reason=info.reason==='network'?'offline':info.reason==='timeout'?'network':info.reason
      return h('div',{className:'cc-warn',role:'status'},h('strong',null,t('local')),' · ',safeMessage({message:reason},t,'httpOther'),
        info.retryAt>Date.now()?` · ${t('again')} ${new Date(info.retryAt).toLocaleTimeString()}`:'',h('div',null,t('localNote')))
    }
    function search(t,value,change) {
      return h('input',{type:'search',className:'cc-field',placeholder:t('search'),'aria-label':t('search'),value,onChange:e=>change(e.target.value)})
    }
    const tag = text => h('span',{className:'cc-tag'},text)
    const chosen = p => p.models.filter(m=>m.enabled && !m.missing && catalog.kinds.includes(m.kind)).length
    function SharedKey({t,kind,info,operations,disabled,updated}) {
      const [key,setKey]=useState('')
      const [pending,setPending]=useState(false)
      const [notice,setNotice]=useState('')
      async function change() {
        if (!key.trim() || /[^\x21-\x7e]/.test(key.trim())) return setNotice(t('keyError'))
        setPending(true)
        try {
          if (!(await operations.store(refs[kind],key.trim())).ok) throw Error()
          setKey(''); setNotice(t('keyDone')); updated()
        } catch { setNotice(t('keyError')) } finally { setPending(false) }
      }
      return h('div',{className:'cc-editline'},t(kind),
        h('input',{className:'cc-field',type:'password',autoComplete:'new-password','aria-label':`${t(kind)} API Key`,
          value:key,placeholder:info?.configured ? t('keySaved') : info ? t('keyBlank') : t('unknownKey'),
          disabled:disabled || pending || !info?.writable,onChange:e=>{setKey(e.target.value); setNotice('')}}),
        button(t('keyUpdate'),change,disabled || pending || !info?.writable || !key.trim()),
        notice && h('span',{role:'status'},notice))
    }

    function ManualEditor({initial,provider,t,operations,form,finish,readOnly,nested=false}) {
      const [draft,setDraft]=useState(()=>catalog.editDraft(provider))
      const [secret,setSecret]=useState('')
      const [busy,setBusy]=useState(false)
      const [problem,setProblem]=useState('')
      const [confirming,setConfirming]=useState(false)
      const [stored,setStored]=useState(null)
      const [checked,setChecked]=useState(false)
      const saving=useRef(false)
      const original=initial.providers?.[provider.id]
      const model=draft.models[0]
      const locked=busy || readOnly
      const same=catalog.sameManual(original,draft)
      const keyBound=same && original?.keyURL===catalog.sourceOf(draft) && !!original.apiKeyRef
      const target=keyBound && !secret ? catalog.checkTarget(draft) : ''
      useEffect(()=>{
        let current=true
        const ref=original?.apiKeyRef
        if (ref?.startsWith('DSH_CC_PROVIDER_MANUAL_')) void operations.describe([ref]).then(res=>{
          if(current && res.ok)setStored(!!res.value[ref]?.configured)
        }).catch(()=>{})
        return ()=>{current=false}
      },[original])
      function change(fields,identity=false) {
        setProblem('');setConfirming(false)
        if(identity){setSecret('');setChecked(false)}
        setDraft(prev=>({...prev,...fields}))
      }
      function changeModel(fields,identity=false) {
        change({models:[{...model,...fields}]},identity)
      }
      async function check() {
        if(!target || busy) return
        setBusy(true);setProblem('');setChecked(false)
        try {
          if (JSON.stringify(form.getSnapshot().value.providers?.[provider.id])!==JSON.stringify(original)) throw Error('conflict')
          const row=await catalog.checkManual(operations,draft)
          changeModel({priceText:row.priceText,priceSource:row.priceSource,updatedAt:row.updatedAt})
          setChecked(true)
        } catch(e) { setProblem(safeMessage(e,t,'fetchingFailed')) } finally { setBusy(false) }
      }
      async function submit(removing=false) {
        if (saving.current || locked) return
        saving.current=true;setBusy(true);setProblem('')
        try {
          if (removing) {
            const s=form.getSnapshot()
            if (!original || JSON.stringify(s.value.providers?.[provider.id])!==JSON.stringify(original)) throw Error('conflict')
            const actions=[{op:'unset',path:['providers',provider.id]}]
            const kept=(s.value.favorites || []).filter(token=>!token.startsWith(`${provider.id}::`))
            if (kept.length!==(s.value.favorites || []).length) actions.push({op:'set',path:['favorites'],value:kept})
            if(!await form.mutate(actions,s.revision)) throw Error('conflict')
          } else {
            if (stored===false && !secret.trim()) throw Error('needKey')
            await catalog.commitManual(operations,form,initial,draft,secret)
          }
          setSecret('');finish(t(removing?'saved':'manualSaved'))
        } catch(e) { setProblem(safeMessage(e,t,'failed')) }
        finally {saving.current=false;setBusy(false)}
      }
      const field=(caption,value,set,props={})=>h('label',null,small(t(caption)),h('input',{
        className:'cc-field',value,disabled:locked,spellCheck:false,autoComplete:'off',onChange:e=>set(e.target.value),...props}))
      return h('section',{className:'cc-stack cc-manual','aria-label':t('manual')},
        h('div',{className:'cc-line'},h('strong',null,t(original?'manual':'addModel')),tag(t('configurationOnly'))),
        small(t('manualHint')),nested && small(t('manualWarning')),
        h('div',{className:'cc-tabs',role:'group','aria-label':t('kindLabel')},catalog.kinds.map(kind=>
          button(t(kind),()=>{if(kind!==model.kind)changeModel({kind},true)},locked,{key:kind,'aria-pressed':kind===model.kind}))),
        h('div',{className:'cc-fields'},
          field('modelId',model.id,id=>changeModel({id},true),{required:true,maxLength:512,placeholder:t('idHint'),autoFocus:true}),
          field('display',model.name,name=>changeModel({name}),{maxLength:256,placeholder:t('manualExample')})),
        field('manualUrl',draft.apiURL,apiURL=>change({apiURL},true),{type:'url',required:true,maxLength:2048,placeholder:'https://api.example.com/v1'}),
        field('manualKey',secret,v=>{setSecret(v);setProblem('');setChecked(false)},{type:'password',autoComplete:'new-password',maxLength:8192,
          required:!keyBound || stored===false,placeholder:keyBound && stored!==false?t('keySaved'):t('keyRequired')}),
        original && !same && small(t('manualRebind')),
        target ? h('div',{className:'cc-stack'},h('div',{className:'cc-line'},button(t('verify'),check,locked || stored===false),small(`GET ${target}`)),
          checked && h('div',{className:'cc-done',role:'status'},t('verified'),' ',catalog.label(model))) : small(t('checkHint')),
        h('div',{className:'cc-fields'},field('manualName',draft.displayName,displayName=>change({displayName}),{maxLength:100}),
          field('notes',model.feature || '',feature=>changeModel({feature}),{maxLength:240})),
        h('div',{className:'cc-line'},small(t('modelOn')),toggle(t('modelOn'),model.enabled!==false,()=>changeModel({enabled:!model.enabled}),locked)),
        small(t('manualLimit')),error(problem),confirming ? h('div',{className:'cc-footer'},small(t('manualRemove')),
          button(t('cancel'),()=>setConfirming(false),busy),button(t('remove'),()=>submit(true),locked)) :
          h('div',{className:'cc-footer'},original && button(t('remove'),()=>setConfirming(true),locked),
            button(t('cancel'),()=>finish(''),busy),button(t(busy?'saving':'save'),()=>submit(false),locked,{className:'cc-btn cc-save'})))
    }

    function ProviderEditor({initial,provider,t,operations,form,finish,readOnly}) {
      const [draft,setDraft]=useState(()=>catalog.editDraft(provider))
      const [secret,setSecret]=useState('')
      const [query,setQuery]=useState('')
      const [kind,setKind]=useState('all')
      const [favorites,setFavorites]=useState(()=>new Set(initial.favorites || []))
      const [stage,setStage]=useState('')
      const [failure,setFailure]=useState('')
      const [info,setInfo]=useState({})
      const [revision,recheck]=useState(0)
      const [manual,setManual]=useState(null)
      const [manualNotice,setManualNotice]=useState('')
      const inFlight=useRef(false)
      const [confirming,setConfirming]=useState(false)
      const native=provider.id==='senjix'
      const busy=stage!==''
      const locked=busy || readOnly || !!manual
      const source=catalog.sourceOf(draft)
      const changedAddress=!native && source!==catalog.sourceOf(provider)
      const visible=catalog.filter(draft.models,kind,query)
      const eligible=visible.filter(m=>!m.missing && catalog.kinds.includes(m.kind))
      const allChecked=eligible.length>0 && eligible.every(m=>m.enabled)
      const patch=fields=>setDraft(old=>({...old,...fields}))
      const patchModel=(id,fields)=>setDraft(old=>({...old,models:old.models.map(m=>m.id===id?{...m,...fields}:m)}))
      const legacyRef=provider.apiKeyRef && (!provider.keyURL || !provider.apiKeyRef.startsWith('DSH_CC_') || provider.apiKeyRef.endsWith('_API_KEY'))
      const wrongNativeURL=native && provider.apiURL && ![catalog.official,catalog.official+'/',catalog.official+'/v1'].includes(provider.apiURL)
      useEffect(()=>{
        let current=true
        const keys=native ? Object.values(refs) : provider.apiKeyRef && !legacyRef ? [provider.apiKeyRef] : []
        if (keys.length) void operations.describe(keys).then(res=>{if (current && res.ok) setInfo(res.value)}).catch(()=>{})
        return ()=>{current=false}
      },[provider,revision])
      async function fetchModels() {
        if (inFlight.current) return
        inFlight.current=true
        setStage('loading'); setFailure('')
        try {
          const next=await catalog.fetchDraft(operations,draft,secret)
          setDraft(next); setQuery(''); setKind('all')
        } catch(e) { setFailure(safeMessage(e,t,'fetchingFailed')) } finally { inFlight.current=false; setStage('') }
      }
      // Only public catalog reads start automatically. Custom endpoints require a click.
      useEffect(()=>{
        if (native && !wrongNativeURL && provider.enabled!==false) void fetchModels()
      },[])
      async function save() {
        setStage('saving'); setFailure('')
        try {
          await catalog.commitDraft(operations,form,initial,draft,secret,favorites)
          finish(t('saved'))
        } catch(e) { setFailure(safeMessage(e,t,'failed')) } finally { setStage('') }
      }
      async function remove() {
        setStage('saving'); setFailure('')
        try {
          const snapshot=form.getSnapshot()
          if (JSON.stringify(initial.providers?.[provider.id])!==JSON.stringify(snapshot.value.providers?.[provider.id])) throw Error('conflict')
          const edits=[{op:'unset',path:['providers',provider.id]}]
          const keep=(snapshot.value.favorites || []).filter(key=>!key.startsWith(`${provider.id}::`))
          if (keep.length!==snapshot.value.favorites?.length) edits.push({op:'set',path:['favorites'],value:keep})
          if (!await form.mutate(edits,snapshot.revision)) throw Error('conflict')
          finish(t('saved'))
        } catch(e) { setFailure(safeMessage(e,t,'failed')) } finally { setStage('') }
      }
      function candidate(m) {
        const token=catalog.ref(provider.id,m.id)
        const picked=favorites.has(token)
        const star=()=>setFavorites(prev=>{const set=new Set(prev); if(!set.delete(token))set.add(token); return set})
        return h('div',{className:'cc-model',key:m.id},
          h('label',null,h('input',{type:'checkbox',disabled:locked || m.missing || !catalog.kinds.includes(m.kind),
            checked:m.enabled===true && !m.missing,onChange:e=>patchModel(m.id,{enabled:e.target.checked})}),h(ModelName,{m,t})),
          !native && !m.missing ? h('select',{className:'cc-field cc-select',disabled:locked,value:m.kind,
            'aria-label':`${t('choose')} · ${m.id}`,onChange:e=>{patchModel(m.id,{kind:e.target.value,enabled:false});if(kind!=='all')setKind('all')}},
            ['unknown',...catalog.kinds].map(k=>h('option',{key:k,value:k},t(k)))) : tag(t(m.kind)),
          button(picked?'★':'☆',star,locked,{className:'cc-btn cc-star',title:t('favorite'),'aria-label':`${t('favorite')} · ${m.id}`,'aria-pressed':picked}))
      }
      if (wrongNativeURL) return h('div',{className:'cc-stack'},error(t('legacy')),button(t('cancel'),()=>finish(''),false))
      return h('div',{className:'cc-stack'},
        h('div',{className:'cc-fields'},
          h('label',null,small(t('name')),h('input',{className:'cc-field',autoFocus:!native,maxLength:100,disabled:locked,value:draft.displayName,onChange:e=>patch({displayName:e.target.value})})),
          h('label',null,small(t('url')),h('input',{className:'cc-field',type:'url',spellCheck:false,readOnly:native,disabled:locked,value:native?catalog.official:draft.apiURL,
            placeholder:'https://api.example.com/v1',onChange:e=>{setSecret('');setFailure('');patch({apiURL:e.target.value,needsFetch:true})}}))),
        native ? h(React.Fragment,null,small(t('publicHint')),
          h('details',null,h('summary',null,t('shared')),catalog.kinds.map(k=>h(SharedKey,{key:k,kind:k,info:info[refs[k]],t,operations,disabled:locked,updated:()=>recheck(x=>x+1)})))) :
          h(React.Fragment,null,h('label',null,small(t('secret')),h('input',{type:'password',className:'cc-field',disabled:locked,value:secret,autoComplete:'new-password',
            placeholder:!changedAddress && info[provider.apiKeyRef]?.configured ? t('keySaved') : t('keyOptional'),
            onChange:e=>{setSecret(e.target.value);patch({needsFetch:true})}})),
            small(changedAddress && provider.apiURL ? t('keyChanged') : legacyRef ? t('resetHint') : t('customHint'))),
        h('div',{className:'cc-line cc-rule'},h('strong',null,t('models')),
          h('div',{className:'cc-flex'},
            button(`＋ ${t('addModel')}`,()=>{
              setManualNotice('')
              const url=catalog.sourceOf(draft) ? draft.apiURL : ''
              setManual({initial:form.getSnapshot().value,provider:catalog.newManual(draft.displayName,url)})
            },readOnly || !!manual || stage==='saving'),
            button(stage==='loading'?t('loading'):draft.syncedAt?t('refresh'):t('get'),fetchModels,busy || !!manual || (!native && !draft.apiURL.trim())))),
        stage==='loading' && h('progress',{'aria-label':t('loading')}),
        error(failure),
        draft.local && h(LocalNotice,{t,info:draft.local}),
        manualNotice && h('div',{role:'status',className:'cc-done'},manualNotice),
        manual && h(ManualEditor,{...manual,t,form,operations,nested:true,readOnly,finish:message=>{setManual(null);setManualNotice(message)}}),
        h('div',{className:'cc-line',role:'status'},small(`${t('chosen')} ${chosen(draft)} / ${draft.models.filter(m=>!m.missing).length}`),
          small(draft.syncedAt?`${t('lastSync')} · ${date(draft.syncedAt)}`:t('notSynced'))),
        draft.syncedAt>0 && small(`${t(draft.local?'oldRate':'source')} · ${draft.source}`),
        draft.needsFetch ? small(t('refetch')) : draft.models.length>0 && h(React.Fragment,null,
          search(t,query,setQuery),
          h('div',{className:'cc-line'},h('div',{className:'cc-filters'},['all',...catalog.kinds,...(native?[]:['unknown']),'chosen'].map(k=>
            button(t(k),()=>setKind(k),busy,{key:k,'aria-pressed':kind===k}))),
            button(t(allChecked?'clear':'selectAll'),()=>patch({models:catalog.selectVisible(draft.models,visible,!allChecked)}),locked || !eligible.length,{className:'cc-action'})),
          h('div',{className:'cc-list'},visible.length?visible.map(candidate):small(t('noMatch'))),
          draft.models.some(m=>m.catalogOnly) && small(t('onlyHint'))),
        confirming ? h('div',{className:'cc-footer'},small(t('confirmRemove')),button(t('cancel'),()=>setConfirming(false),busy),button(t('remove'),remove,locked)) :
          h('div',{className:'cc-footer'},!native && initial.providers?.[provider.id] && button(t('remove'),()=>setConfirming(true),locked),
            h('div',{className:'cc-grow'},small(t('changed'))),button(t('cancel'),()=>finish(''),stage==='saving'||!!manual),
            button(t(stage==='saving'?'saving':'save'),save,locked || draft.needsFetch,{className:'cc-btn cc-save'})))
    }

    function useList(value,operations,active) {
      const [live,setLive]=useState(null)
      const [stale,setStale]=useState(false)
      const list=catalog.providers(value)
      const read=active
        ? [...new Set(list.filter(p=>p.enabled!==false && !p.manual && p.models.length>0).map(p=>p.id))].sort().join(',')
        : ''
      useEffect(()=>{
        if (!read) {setLive(null);setStale(false);return}
        let current=true
        setLive(null)
        setStale(false)
        operations.publicRates(read.split(',')).then(result=>{
          if(!current)return
          setLive(result)
          const failed=Object.values(result.providers||{}).find(seat=>!seat || seat.error)
          setStale(failed ? failed.local || true : false)
        }).catch(()=>{if(current){setLive(null);setStale(true)}})
        return ()=>{current=false}
      },[read])
      return {providers:catalog.withPrices(list,live,!!read&&live===null&&!stale),stale}
    }
    function CreationSection({form,t,operations}) {
      const state=useForm(form)
      const [editor,setEditor]=useState(null)
      const [message,setMessage]=useState('')
      const [query,setQuery]=useState('')
      const {busy,failure,write}=useWrite(form,t)
      const value=state.value || {}
      const {providers,stale}=useList(value,operations,!editor)
      const locked=busy || !state.writable || !!editor
      const edit=provider=>{setMessage('');setEditor({provider,initial:value})}
      const finish=msg=>{setEditor(null);setMessage(msg);setQuery('')}
      const add=()=>edit({id:`provider-${crypto.randomUUID()}`,displayName:'',apiURL:'',enabled:true,models:[]})
      const selected=catalog.kinds.flatMap(k=>catalog.options(providers,k))
      const listed=catalog.filter(selected,'all',query)
      if (state.status!=='ready') return h('div',{role:'status'},t(state.status==='loading'?'pending':'noAccess'))
      const cards=editor && !providers.some(p=>p.id===editor.provider.id) ? [...providers,editor.provider] : providers
      return h('section',{className:'cc-root','data-creation-center':'providers-v14'},h('style',null,css),
        h('header',null,h('h2',null,t('title')),small(t('providerGuide'))),
        h('div',{className:'cc-line'},h('strong',null,t('master')),
          h('div',{className:'cc-flex'},small(t(value.enabled?'enabled':'disabled')),toggle(t('master'),!!value.enabled,()=>write('enabled',!value.enabled),busy || !state.writable))),
        !state.writable && small(t('readonly')),error(failure),!editor && stale && (stale===true?small(t('lastKnown')):h(LocalNotice,{t,info:stale})),
        h('div',{className:'cc-stack'},h('h2',null,t('providers')),
          cards.map(p=>{
            const open=editor?.provider.id===p.id
            const native=p.id==='senjix'
            return h('section',{className:'cc-card',key:p.id,'data-open':open},
              h('div',{className:'cc-row'},
                h('div',{className:'cc-grow'},h('div',{className:'cc-flex'},h('span',{className:'cc-title'},p.manual ? p.models[0]?.name || p.models[0]?.id || t('addModel') : p.displayName || t(open && !value.providers?.[p.id]?'add':'unnamed')),tag(t(p.manual?'manual':native?'native':'custom'))),
                  p.apiURL && h('div',null,small(p.apiURL)),
                  !open && small(p.enabled===false?t('off'):p.manual?`${p.displayName} · ${p.models[0]?.id} · ${t(p.models[0]?.kind || 'unknown')}`:p.syncedAt ? `${t('lastSync')} · ${date(p.syncedAt)}` : t('notSynced'))),
                h('div',{className:'cc-flex'},small(`${t('chosen')} ${chosen(p)}`),
                  toggle(`${p.displayName} · ${t('status')}`,p.enabled!==false,()=>{
                    const {id,...record}=catalog.providers(value).find(current=>current.id===p.id)
                    return write('providers',{...value.providers,[id]:{...record,enabled:!p.enabled}})
                  },locked),
                  !open && button(t('edit'),()=>edit(p),!!editor || busy,{'aria-label':`${t('edit')} · ${p.displayName || t('unnamed')}`}))),
              open && h('div',{className:'cc-rule',style:{marginTop:12}},h(editor.provider.manual?ManualEditor:ProviderEditor,{...editor,t,operations,form,finish,readOnly:!state.writable})))
          }),
          !editor && h('div',{className:'cc-create'},button(`＋ ${t('add')}`,add,locked,{className:'cc-btn cc-add'}),
            button(`＋ ${t('addModel')}`,()=>edit(catalog.newManual()),locked,{className:'cc-btn cc-add'})),
          message && h('div',{role:'status',className:'cc-done'},message)),
        !editor && selected.length>0 && h('section',{className:'cc-stack cc-rule'},h('h2',null,`${t('onList')} · ${selected.length}`),
          selected.length>4 && search(t,query,setQuery),
          h('div',{className:'cc-list'},listed.length ? listed.map(m=>h('div',{className:'cc-model',key:m.value},h(ModelName,{m,t}),tag(t(m.kind)),small(m.provider))) : small(t('noMatch')))),
        !editor && value.history?.length>0 && h('details',{className:'cc-rule'},h('summary',null,t('history')),
          h('div',{className:'cc-list'},value.history.slice().reverse().map(item=>h('div',{key:item.id,className:'cc-model'},
            h('span',{className:'cc-grow'},item.model,' · ',item.status,' ',item.taskId),small(date(item.createdAt)))))))
    }

    function ProjectPanel({form,t,operations,project,close}) {
      const dialog=useRef(null)
      const state=useForm(form)
      const value=state.value || {}
      const [kind,setKind]=useState('image')
      const [query,setQuery]=useState('')
      const [busy,setBusy]=useState(false)
      const [failure,setFailure]=useState('')
      const {providers,stale}=useList(value,operations,true)
      const current=value.projects?.[project]?.[kind] || ''
      const choices=catalog.options(providers,kind)
      const shown=catalog.filter(choices,'all',query)
      const active=choices.find(m=>m.value===current)
      const favorite=m=>value.favorites?.includes(m.value) ? 1 : 0
      const locked=state.status!=='ready' || !state.writable || busy
      useEffect(()=>{
        const panel=dialog.current
        if (!panel.open) panel.showModal()
        return ()=>{if(panel.open)panel.close()}
      },[])
      async function pick(token) {
        setFailure(''); setBusy(true)
        try { if(!await catalog.choose(form,project,kind,token)) throw Error() }
        catch { setFailure(t('failed')) } finally {setBusy(false)}
      }
      const choice=(token,content)=>button(h(React.Fragment,null,h('span',{className:'cc-marker','aria-hidden':true},current===token?'✓':''),content),
        ()=>pick(token),locked,{className:'cc-option',key:token, 'aria-pressed':current===token})
      return h('dialog',{ref:dialog,className:'cc-dialog','aria-label':t('title'),
        onCancel:e=>{e.preventDefault(); close()},onKeyDown:e=>e.stopPropagation(),
        onClick:e=>{e.stopPropagation(); if(e.target!==dialog.current)return
          const r=e.target.getBoundingClientRect(); if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)close()}},
        h('style',null,css),h('div',{className:'cc-stack'},
          h('div',{className:'cc-line'},h('h2',null,t('title')),button('×',close,false,{'aria-label':t('close')})),
          h('div',{className:'cc-tabs'},catalog.kinds.map(k=>button(t(k),()=>{setKind(k);setQuery('');setFailure('')},busy,{key:k,'aria-pressed':kind===k}))),
          current && h('div',{className:'cc-selected',role:'status'},active ? h(React.Fragment,null,small(`${t('chosen')} · ${active.provider}`),h(ModelName,{m:active,t})) :
            h('span',{className:'cc-error'},`${t('unavailable')} · ${current}`)),
          stale && (stale===true?small(t('lastKnown')):h(LocalNotice,{t,info:stale})),error(failure),
          choices.length>0 && search(t,query,setQuery),
          choice('',t('auto')),
          !choices.length ? small(t('noModels')) : !shown.length ? small(t('noMatch')) :
            h('div',{className:'cc-list',key:kind},providers.map(p=>{
              const rows=shown.filter(m=>m.providerId===p.id).sort((a,b)=>favorite(b)-favorite(a))
              if (!rows.length) return null
              return h('div',{key:p.id},h('div',{className:'cc-line',style:{margin:'8px 0'}},h('strong',null,p.displayName || p.id),small(p.apiURL)),
                rows.map(m=>choice(m.value,h(React.Fragment,null,h(ModelName,{m,t}),favorite(m)?'★':null))))
            })),busy && small(t('saving'))))
    }

    function Composer(props) {
      const {form,t,operations,sessionId}=props
      const state=useForm(form)
      const [open,setOpen]=useState(false)
      const {busy,failure,write}=useWrite(form,t)
      const Portal=props.useDocumentPortal()
      const project=props.useSessions(s=>s.byId[sessionId]?.cwd)
      const enabled=state.value?.enabled===true
      const ready=state.status==='ready'
      const trigger=useRef(null)
      const close=()=>{setOpen(false);trigger.current?.focus()}
      useEffect(()=>setOpen(false),[sessionId,project])
      return h('div',{className:'cc-trigger'},h('style',null,css),
        button(`${t('short')} ▾`,()=>setOpen(true),!ready || !project,{ref:trigger,title:!project?t('notReady'):`${t('title')} · ${t('pick')}`,'aria-expanded':open,'aria-haspopup':'dialog'}),
        toggle(`${t('title')} · ${t('master')}`,enabled,()=>write('enabled',!enabled),!ready || busy || !state.writable),
        error(failure),open && project && h(Portal,null,h(ProjectPanel,{form,t,operations,project,close,key:project})))
    }

    return {
      inject:['slots','locale','configForms','remote','remote.credentials','remote.llm'],
      apply(ctx) {
        const form=ctx.configForms.get(NS)
        const dict=i=>Object.fromEntries(Object.entries(copy).map(([key,pair])=>[key,pair[i]]))
        ctx.effect(()=>ctx.locale.register('creationCenter',{zh:dict(0),en:dict(1)}),'creation-center: locale')
        const t=ctx.locale.bind('creationCenter')
        const operations={fetch:request=>ctx.remote.llm.discoverModels(NS,request),describe:refs=>ctx.remote.credentials.describe(refs),store:(ref,value)=>ctx.remote.credentials.set(ref,value),remove:ref=>ctx.remote.credentials.unset(ref)}
        const ratesInFlight=new Map()
        // Opening the center refreshes public catalog prices for the configured
        // providers only. These read-only requests never change runVerifiedAt.
        operations.publicRates=(providerIds=[])=>Promise.all([...new Set(providerIds)].map(async provider=>{
          if(!ratesInFlight.has(provider)){
            const pending=catalog.publicRates(operations.fetch,[provider]).then(result=>result.providers[provider])
            ratesInFlight.set(provider,pending)
            const clear=()=>{if(ratesInFlight.get(provider)===pending)ratesInFlight.delete(provider)}
            void pending.then(clear,clear)
          }
          return [provider,await ratesInFlight.get(provider)]
        })).then(entries=>({providers:Object.fromEntries(entries)}))
        const inject=()=>({form,operations,t})
        ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'creation-center',order:15,locale:'creationCenter',label:()=>t('title'),inject},CreationSection))
        ctx.slots.inject('conversation.input.left',()=>ctx.slots.register({name:'conversation.input.left',id:'creation-center',order:20,locale:'creationCenter',inject},Composer))
      },
    }
  },
})
