import { spawnSync } from "node:child_process";
import { basename, dirname } from "node:path";

/** The plugin's own folder, which git is started from: `-C` names the folder it answers for. */
const HERE = import.meta.dirname;

/**
 * What git answers in a folder, or nothing where it can't. A GIT_DIR of the session's own would answer
 * for another repository than the folder's, so git isn't given the ones that say where a repository is.
 *
 * @param {string} cwd
 * @param {ReadonlyArray<string>} args
 * @returns {string}
 */
const git = (cwd, args) => {
	const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_COMMON_DIR: _common, ...env } = process.env;
	const { stdout } = spawnSync("git", ["-C", cwd, ...args], { cwd: HERE, encoding: "utf8", env });

	return (stdout ?? "").trim();
};

/**
 * The project a session works in: the name of the folder its repository is checked out in, or of the
 * working directory outside one. A worktree names its main checkout, so a session in a worktree asks
 * under the same project as one in the checkout itself.
 *
 * @param {string} cwd
 * @returns {string}
 */
export const projectOf = (cwd) => {
	// Every checkout of a repository shares its .git directory, in the main checkout. A submodule's, or
	// one kept apart with --separate-git-dir, is elsewhere: those name the folder they are in.
	const common = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

	return basename(common) === ".git"
		? basename(dirname(common))
		: basename(git(cwd, ["rev-parse", "--show-toplevel"]) || cwd);
};
