import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SessionShots } from '../src/main/sessionShots'

it('reserves space before saving concurrent captures, then releases it on eviction or close',async()=>{
  const home=await mkdtemp(join(tmpdir(),'ms-shots-'))
  try {
    const dir=join(home,'shots')
    const shots=new SessionShots(dir,6)
    const save=()=>shots.save('image/png','YWJjZA==')
    const [file,extra]=await Promise.all([save(),save()])
    expect(file).toBe(join(dir,'1.png'))
    expect(extra).toBeUndefined()
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect((await stat(file!)).mode & 0o777).toBe(0o600)
    await shots.drop(join(home,'other.png'))
    expect(await save()).toBeUndefined()
    await shots.drop(file!)
    await expect(stat(file!)).rejects.toThrow()
    expect(await shots.save('text/html','YWJjZA==')).toBeUndefined()
    expect(await save()).toBeDefined()
    await shots.close()
    expect(await save()).toBeUndefined()
    await expect(stat(dir)).rejects.toThrow()
  } finally {await rm(home,{recursive:true,force:true})}
})
