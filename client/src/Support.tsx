import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../public/api.ts'

export function Support({ appeal, match, launch }: {
  appeal?: boolean
  match?: { id?: string; version: number; canReport: boolean }
  launch?: { context?: { id?: string; version: number; canReport: boolean } }
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [message, show] = useState('')
  const [receipt, setReceipt] = useState('')
  const [busy, pending] = useState(false)
  const [lookup, setLookup] = useState(false)
  const [context, setContext] = useState(match)
  useEffect(() => {
    if (!launch?.context) return
    setContext(launch.context)
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [launch])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    pending(true)
    show('')
    try {
      const response = await api(lookup ? '/api/support/status' : '/api/support', 'POST', lookup ? fields : {
        ...fields, ...(context?.id ? { matchId: context.id, version: context.version } : {}),
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error)
      if (lookup) show((data.status === 'closed' ? '已处理' : '处理中') + (data.reply ? ' · ' + data.reply : ''))
      else {
        setReceipt(data.receipt)
        setLookup(true)
        show('工单 #' + data.id + ' 已提交。请保存下方查询码。')
      }
    } catch (error) {
      show(error instanceof Error ? error.message : '请求失败')
    } finally {
      pending(false)
    }
  }

  return <>
    {!launch && <button type="button" onClick={() => {
      setContext(match)
      dialog.current?.showModal()
    }}>{appeal ? '账号申诉' : match?.canReport ? '反馈或举报' : '问题反馈'}</button>}
    <dialog className="supportDialog panel" ref={dialog} aria-label={appeal ? '账号申诉' : '问题反馈'}>
      <form method="dialog"><button className="close" aria-label="关闭">×</button></form>
      <form className="roomForm" onSubmit={submit}>
        <h2>{lookup ? '查询处理结果' : appeal ? '账号申诉' : '问题反馈'}</h2>
        {lookup ? <label>工单查询码<input name="receipt" required maxLength={128} value={receipt}
          onChange={(event) => setReceipt(event.target.value)} /></label> : <>
          {context?.canReport ? <label>类型<select name="kind"><option value="feedback">问题反馈</option>
            <option value="report">举报对手</option></select></label>
            : <input type="hidden" name="kind" value={appeal ? 'appeal' : 'feedback'} />}
          {appeal && <label>联系邮箱<input type="email" name="contact" maxLength={254} required /></label>}
          <label>说明<textarea name="body" rows={4} maxLength={2000} required /></label>
          {context?.id && <small>提交时附上当前对局的操作位置和可见卡号。</small>}
        </>}
        <div role="status">{message}</div>
        <button className="primary" disabled={busy}>{lookup ? '查询' : '提交'}</button>
        <button type="button" disabled={busy} onClick={() => { setLookup(!lookup); show('') }}>
          {lookup ? '新建工单' : '查询已有工单'}
        </button>
      </form>
    </dialog>
  </>
}
