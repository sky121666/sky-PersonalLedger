import { ledgerQueryClient, invalidateLedgerChange, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { familyApi, type SaveFamilyMemberParams } from './api'

export const familyCommands = {
  async save(identity: QueryIdentity, id: string | null, payload: SaveFamilyMemberParams, client = ledgerQueryClient) {
    if (identity.userId === null) throw Error('当前用户尚未确认')
    const options = sessionRequestOptions(identity)
    const result = id
      ? await familyApi.updateMember(id, payload, options)
      : await familyApi.createMember(payload, options)
    await invalidateLedgerChange(client, identity, { kind: 'family' })
    return result
  },
  async disable(identity: QueryIdentity, id: string, client = ledgerQueryClient) {
    if (identity.userId === null) throw Error('当前用户尚未确认')
    await familyApi.deleteMember(id, sessionRequestOptions(identity))
    await invalidateLedgerChange(client, identity, { kind: 'family' })
  },
}
