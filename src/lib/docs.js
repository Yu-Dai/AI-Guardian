'use strict';

/**
 * 專案文件（專案脈絡文件與架構圖）：由 AI 維護、不需要宣告範圍。
 * 專案起步時還沒有任務，這兩份文件填完也要能提交，所以它們可以不開任務單獨 commit。
 */

const git = require('./git');
const { matchesAny } = require('./match');

function docPaths(config) {
  return [config.projectDoc, config.archMap].filter(Boolean);
}

function changedFiles(changes) {
  return [...changes.added, ...changes.modified, ...changes.deleted, ...changes.renamed.flatMap(r => [r.from, r.to])];
}

/** 有變更，而且全部都是專案文件。 */
function onlyDocs(files, config) {
  const docs = docPaths(config);
  return files.length > 0 && docs.length > 0 && files.every(f => matchesAny(f, docs));
}

/** 工作區相對於 HEAD 還沒提交的檔案。 */
function pendingFiles(repo) {
  if (!git.hasHead(repo)) return [];
  return changedFiles(git.diffTrees(repo, git.treeOf(repo, 'HEAD'), git.worktreeTree(repo)));
}

/** 把專案文件的修改提交成一筆 commit，只提交這幾個路徑。 */
function commitDocs(repo, files) {
  git.git(['add', '-A', '--', ...files], { cwd: repo.root });
  git.git(['commit', '--no-verify', '--quiet', '-m', 'guardian: 更新專案文件', '--', ...files], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
}

module.exports = { docPaths, changedFiles, onlyDocs, pendingFiles, commitDocs };
