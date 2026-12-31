// node android-webview/release.mjs — собирает и подписывает APK, кладёт fitness-app-native-<версия>.apk в корень проекта.
//
// Первый ключ приложения попал в открытую историю репозитория, поэтому с версии 1.5.0 APK подписан новым. Чтобы он
// ставился поверх старых версий, в подпись вложена «родословная»: старый ключ сам подтверждает замену. Телефон с 1.5.0
// больше не примет обновление, подписанное одним старым ключом. Android 7 и 8 замену не понимают и проверяют старый ключ.
//
// Ключи и пароли лежат вне проекта, в ~/.gradle/fitnessapp. Без новых файлов оттуда выпускать обновления нельзя:
//   android.keystore, signing.json            старый ключ
//   release-2.keystore, signing-2.json        новый ключ
//   lineage.bin                               родословная
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), keys = join(homedir(), ".gradle", "fitnessapp");
const sdk = process.env.ANDROID_HOME || join(homedir(), ".bubblewrap", "android_sdk");
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";
const tools = join(sdk, "build-tools", readdirSync(join(sdk, "build-tools")).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0]);
const key = name => join(keys, name);
const secrets = name => JSON.parse(readFileSync(key(name), "utf8"));

for (const name of ["android.keystore", "signing.json", "release-2.keystore", "signing-2.json", "lineage.bin"])
  if (!existsSync(key(name))) throw new Error(`Нет файла ${key(name)}`);
const old = secrets("signing.json"), next = secrets("signing-2.json");
const env = { ...process.env, ANDROID_HOME: sdk, OLD_STORE: old.storePassword, OLD_KEY: old.keyPassword, NEW_STORE: next.storePassword, NEW_KEY: next.keyPassword };
const apksigner = (...args) => execFileSync(java, ["-jar", join(tools, "lib", "apksigner.jar"), ...args], { env, encoding: "utf8" });

execFileSync(process.platform === "win32" ? ".\\gradlew.bat" : "./gradlew", ["assembleRelease", "--console=plain", "-q"], { cwd: here, env, stdio: "inherit", shell: true });

const version = readFileSync(join(here, "app", "build.gradle"), "utf8").match(/versionName "(.+?)"/)[1];
const built = join(here, "app", "build", "outputs", "apk", "release", "app-release.apk"), out = join(here, "..", `fitness-app-native-${version}.apk`);
copyFileSync(built, out);
apksigner("sign", "--ks", key("android.keystore"), "--ks-key-alias", "android", "--ks-pass", "env:OLD_STORE", "--key-pass", "env:OLD_KEY",
  "--next-signer", "--ks", key("release-2.keystore"), "--ks-key-alias", "fitness", "--ks-pass", "env:NEW_STORE", "--key-pass", "env:NEW_KEY",
  "--lineage", key("lineage.bin"), "--rotation-min-sdk-version", "28", out);
rmSync(out + ".idsig", { force: true });
console.log(apksigner("verify", "--print-certs", "-v", out).split(/\r?\n/).filter(l => /^Verif|SHA-256 digest/.test(l) && !/public key/.test(l)).join("\n"));
console.log(out);
