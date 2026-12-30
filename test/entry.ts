import { Store }         from '@itrocks/store'
import type { Document } from './document'

@Store()
export class Entry
{

	constructor(public document?: Document) {}

}
