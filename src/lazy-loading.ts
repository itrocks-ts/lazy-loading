import { baseType }          from '@itrocks/class-type'
import { isAnyType }         from '@itrocks/class-type'
import type { ObjectOrType } from '@itrocks/class-type'
import { Type }              from '@itrocks/class-type'
import { metadataNameOf }    from '@itrocks/decorator/property'
import { CollectionType }    from '@itrocks/property-type'
import { DeferredType }      from '@itrocks/property-type'
import { ReflectClass }      from '@itrocks/reflect'
import { ReflectProperty }   from '@itrocks/reflect'
import { dataSource }        from '@itrocks/storage'
import { JSON }              from '@itrocks/store'
import { storeFormatOf }     from '@itrocks/store'
import { storeOf }           from '@itrocks/store'

export const PROTECT_GET = Symbol('protectGet')

type ModuleType = Record<string, any>

export type PropertyDescriptorWithProtectGet = PropertyDescriptor & ThisType<any> & { [PROTECT_GET]?: true }

const deferredActions = new Array<() => boolean>
const deferredModules = new Array<[ModuleType, ModuleType]>

function defineCollectionProperty<T extends object>(elementType: Type, property: keyof T, builtClass: Type<T>)
{
	const metadataName = metadataNameOf(property)
	const propertyIds  = property.toString() + 'Ids'

	const descriptor: PropertyDescriptorWithProtectGet = {
		configurable: true,
		enumerable:   true,

		async get()
		{
			const ids = this[propertyIds]
			return this[property] = ids
				? await dataSource().readMultiple(elementType, ids)
				: await dataSource().readCollection(this, property, elementType)
		},

		set(value)
		{
			delete this[propertyIds]
			Object.defineProperty(this, property, { configurable: true, enumerable: true, value, writable: true })
			Reflect.defineMetadata(PROTECT_GET, false, this, metadataName)
		}

	}
	Object.defineProperty(builtClass.prototype, property, descriptor)
	Reflect.defineMetadata(PROTECT_GET, true, builtClass.prototype, metadataName)
	return property
}

function defineCollectionPropertyAction<T extends object>(
	BuiltClass: Type<T>, properties: Array<keyof T>, property: ReflectProperty<T>
) {
	const type = property.collectionType.elementType.lead
	if (isAnyType(type)) {
		properties.push(defineCollectionProperty(type, property.name, BuiltClass))
		return true
	}
	return false
}

function defineObjectProperty<T extends object>(type: Type, property: keyof T, builtClass: Type<T>)
{
	const metadataName = metadataNameOf(property)
	const propertyId   = property.toString() + 'Id'
	const readType     = (type === baseType(builtClass)) ? builtClass : type

	const descriptor: PropertyDescriptorWithProtectGet = {
		configurable: true,
		enumerable:   true,

		async get()
		{
			const id = this[propertyId]
			return this[property] = id
				? await dataSource().read(readType, id)
				: undefined
		},

		set(value)
		{
			delete this[propertyId]
			Object.defineProperty(this, property, { configurable: true, enumerable: true, value, writable: true })
			Reflect.defineMetadata(PROTECT_GET, false, this, metadataName)
		}

	}
	Object.defineProperty(builtClass.prototype, property, descriptor)
	Reflect.defineMetadata(PROTECT_GET, true, builtClass.prototype, metadataName)
	return property
}

function defineObjectPropertyAction<T extends object>(
	BuiltClass: Type<T>, properties: Array<keyof T>, property: ReflectProperty<T>
) {
	const type = property.type.lead
	if (isAnyType(type)) {
		properties.push(defineObjectProperty(type, property.name, BuiltClass))
		return true
	}
	return false
}

export function initClass<T extends object>(classType: Type<T>): Type<T> | undefined
{
	try {
		if (!storeOf(classType)) return
	}
	catch {
		return
	}
	return initEntity(classType)
}

function initEntity<T extends object>(classType: Type<T>, entry?: { module: ModuleType, name: string })
{
	const properties: Array<keyof T> = []

	// @ts-ignore TS2415 classType is always a heritable class, not a function.
	const BuiltClass: Type<T> = (() => class extends classType<T>
	{
		constructor(...args: any[])
		{
			super(...args)
			for (const property of properties) {
				const value = Object.getOwnPropertyDescriptor(this, property)?.value
				if ((value === undefined) || (Array.isArray(value) && !value.length)) {
					// @ts-ignore TS2536 Type 'keyof T' cannot be used to index type 'this'.
					delete this[property]
				}
				else {
					Reflect.defineMetadata(PROTECT_GET, false, this, metadataNameOf(property))
				}
			}
		}
	})()

	// Reflecting a relation can load a module whose decorators already need this constructor.
	if (entry) {
		entry.module[entry.name] = BuiltClass
	}

	let resultingBuiltClass = undefined
	for (const property of new ReflectClass(classType).properties) {
		const storage = storeOf(classType, property.name)
		if ((storage === false) || isJsonProperty(classType, property.name)) continue
		const propertyType = property.type
		if (!propertyType) continue
		if (propertyType instanceof CollectionType) {
			if (defineCollectionPropertyAction(BuiltClass, properties, property)) {
				resultingBuiltClass = BuiltClass
			}
			else if (propertyType.elementType.type instanceof DeferredType) {
				resultingBuiltClass = BuiltClass
				deferredActions.push(() => defineCollectionPropertyAction(BuiltClass, properties, property))
			}
		}
		else if (defineObjectPropertyAction(BuiltClass, properties, property)) {
			resultingBuiltClass = BuiltClass
		}
		else if (propertyType?.type instanceof DeferredType) {
			resultingBuiltClass = BuiltClass
			deferredActions.push(() => defineObjectPropertyAction(BuiltClass, properties, property))
		}
	}

	return resultingBuiltClass
}

export function initLazyLoading()
{
	const already   = new Map<ModuleType, ModuleType | undefined>
	let   resolving = false
	const Module    = require('module')
	const superRequire: (...args: any) => typeof Module = Module.prototype.require

	function initModule(module: ModuleType | undefined, original: ModuleType)
	{
		let   defer: boolean | undefined
		const replacements = new Map<Type, Type>
		for (const [name, type] of Object.entries(original)) {
			defer = (defer === undefined)
				? (type === undefined)
				: (defer && (type === undefined))
			if (!isAnyType(type) || !storeOf(type)) {
				if (module) {
					module[name] = type
				}
				continue
			}
			if (!module) {
				module = { ...original }
				already.set(original, module)
			}
			const replacement = replacements.get(type) ?? initEntity(type, { module, name }) ?? type
			replacements.set(type, replacement)
			module[name] = replacement
		}
		return {
			defer,
			module: module ?? (defer ? { ...original } : original)
		}
	}

	function resolveDeferred()
	{
		// Resolving a relation can load another module and re-enter the require hook.
		if (resolving) return
		resolving = true
		try {
			while (deferredModules.length) {
				const index = deferredModules.findLastIndex(
					([original]) => Object.values(original).some(value => value !== undefined)
				)
				if (index < 0) break
				const [original, module] = deferredModules[index]
				deferredModules.splice(index, 1)
				initModule(module, original)
			}
			for (let index = deferredActions.length - 1; index >= 0; index --) {
				if (deferredActions[index]()) {
					deferredActions.splice(index, 1)
				}
			}
		}
		finally {
			resolving = false
		}
	}

	Module.prototype.require = function()
	{
		const original      = superRequire.call(this, ...arguments)
		const alreadyModule = already.get(original)
		if (alreadyModule) {
			return alreadyModule
		}
		already.set(original, original)

		const { defer, module } = initModule(alreadyModule, original)
		if (defer) {
			for (const name of Object.keys(original)) {
				Object.defineProperty(module, name, {
					configurable: true,
					enumerable:   true,
					get()
					{
						if ((original[name] === undefined) || resolving) return undefined
						resolveDeferred()
						return Object.getOwnPropertyDescriptor(module, name)?.value
					},
					set(value)
					{
						let descriptor = Object.getOwnPropertyDescriptor(original, name)
							?? { configurable: true, enumerable: true }
						delete descriptor.get
						delete descriptor.set
						descriptor.value = value
						Object.defineProperty(module, name, descriptor)
					}
				})
			}
			already.set(original, module)
			deferredModules.push([original, module])
		}

		resolveDeferred()

		return module ?? original
	}

}

export function isJsonProperty<T extends object>(target: ObjectOrType<T>, property: keyof T): boolean
{
	return storeFormatOf(target, property) === JSON
}
