require('@itrocks/class-file/automation')

const storage             = require('@itrocks/storage')
const assert              = require('node:assert/strict')
const { test }            = require('node:test')
const { initLazyLoading } = require('../cjs/lazy-loading')

initLazyLoading()

// Reflecting Entry loads Document, which captures the Entry constructor during module initialisation.
const { Entry }    = require('./.compiled/entry')
const { Document } = require('./.compiled/document')

test('a circular import captures the same constructor as a later import', () =>
{
	const document = new Document()
	const entry    = new Document.entryType(document)

	assert.equal(entry.constructor, Entry)
	assert.equal(entry.document, document)
})

test('both sides of a circular relation load the exported classes', async context =>
{
	const document = Object.assign(new Document(), { id: 1 })
	const entry    = Object.assign(new Entry(), { documentId: 1 })

	context.mock.method(storage, 'dataSource', () => ({
		read(type, id)
		{
			assert.equal(type, Document)
			assert.equal(id, document.id)
			return document
		},
		readCollection(owner, property, type)
		{
			assert.equal(owner, document)
			assert.equal(property, 'entries')
			assert.equal(type, Entry)
			return [entry]
		}
	}))

	assert.equal(await entry.document, document)
	assert.deepEqual(await document.entries, [entry])
})
