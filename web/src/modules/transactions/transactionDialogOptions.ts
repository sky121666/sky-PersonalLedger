import type { Account } from '@/modules/accounts'
import type { Category, Tag } from '@/modules/classification'
import type { FamilyMember } from '@/modules/family'

export type TransactionDialogOptionSource =
  | 'categories'
  | 'accounts'
  | 'familyMembers'
  | 'tags'

export interface TransactionDialogOptions {
  categories: Category[]
  accounts: Account[]
  familyMembers: FamilyMember[]
  tags: Tag[]
  failures: Partial<Record<TransactionDialogOptionSource, unknown>>
}

