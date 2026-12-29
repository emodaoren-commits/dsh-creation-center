// Namespaced DSH tool interface. No implicit endpoint or credentials.
export const mediaTools = Object.freeze({image:'creation_image',video:'creation_video',audio:'creation_audio'})
export const hostSource = 'dsh://media-tools'
export const API_VERIFICATION = []
// No network-generation adapters are bundled. Custom URLs are catalog-only.
export function adapterFor(){return null}
export function hostRows(ctx) {
  const rows=[]
  for(const [kind,name] of Object.entries(mediaTools)) {
    const props=ctx.tools.get(name)?.parameters?.properties
    if (!props?.action?.enum?.includes('quote') || !Array.isArray(props?.model?.enum)) continue
    for (const id of new Set(props.model.enum)) {
      if(typeof id!=='string'||!id.trim()||id!==id.trim()||id.length>160||/[\x00-\x1f]|::/.test(id)) continue
      if(rows.some(row=>row.id===id)) throw Error('ambiguous_model')
      rows.push({id,name:`${kind} · ${id}`,kind,verification:'unverified'})
    }
  }
  if(!rows.length)throw Error('empty_catalog')
  return rows
}
