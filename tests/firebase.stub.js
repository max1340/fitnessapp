globalThis.writes = [];
export const getDatabase = () => ({}), ref = (_,path) => path,
  set = async (path,data) => globalThis.writes.push([path,data]), remove = async path => globalThis.writes.push([path,null]),
  update = set, onValue = () => () => {}, app = {}, auth = {currentUser:{uid:'tester1'}},
  authErrorMessage = String, signIn = set, signUp = set, signOutUser = set, reauthenticate = set, deleteCurrentUser = async () => { if (globalThis.failAuth) throw Error("network"); }, sendReset = set;
