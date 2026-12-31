const fs = require("node:fs");
for (const name of ["calibration", "ridge", "sample", "spool"]) {
  try {
    fs.copyFileSync(
      name + ".example.json",
      name + ".json",
      fs.constants.COPYFILE_EXCL,
    );
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }
  }
}
