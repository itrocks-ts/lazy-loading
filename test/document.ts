import { Store } from '@itrocks/store'
import { Entry } from './entry'

@Store()
export class Document
{

	static entryType = Entry

	entries!: Entry[]

}
