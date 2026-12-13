import {User} from './user.js'

describe('User', () => {
  it('should be defined', () => {
    expect(new User({id: '1'})).toBeDefined()
  })
})
