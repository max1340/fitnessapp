globalThis.writes = [];
export const getDatabase = () => ({}), ref = (_,path) => path, query = path => path, orderByChild = () => {}, limitToLast = () => {},
  set = async (path,data) => { if (globalThis.failWrite) throw Error("offline"); globalThis.writes.push([path,data]); }, remove = async path => globalThis.writes.push([path,null]),
  update = set, onValue = () => () => {}, app = {}, auth = {currentUser:{uid:'tester1'}},
  authErrorMessage = String, signIn = set, signUp = set, signOutUser = set, reauthenticate = set, deleteCurrentUser = async () => { if (globalThis.failAuth) throw Error("network"); }, sendReset = set;

export const updateUserName = async name => {
  if (globalThis.failAuth) throw Object.assign(Error("network"), { code:"auth/network-request-failed" });
  globalThis.authName = name;
};

export async function runTransaction(path, fn) {
  const current = globalThis.remote?.get(path) ?? null;
  const value = fn(current);
  if (value === undefined) return { committed:false };
  globalThis.remote?.set(path,value);
  await set(path,value);
  return { committed:true };
}
