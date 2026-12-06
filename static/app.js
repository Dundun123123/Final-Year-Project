/* Workspace entry point. Feature scripts are loaded in index.html. */
syncApiState();
loadFiles()
  .then(() => {
    const entry = new URLSearchParams(location.search);
    const file = files.find((item) => item.file_id === entry.get("file"));
    const subject = entry.get("subject");
    if ([...$("#scope").options].some((option) => option.value === subject))
      $("#scope").value = subject;
    openPage("workspace", "学习工作台", "学习工作台");
    if (file) loadWorkspacePdf(file.file_id);
    else renderWorkspaceFiles();
    if (entry.get("import") === "1") showUpload();
  })
  .catch((error) => toast(error.message));
