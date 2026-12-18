
## How CMake Works

CMake does not build anything itself. It reads your `CMakeLists.txt` and writes the build files of a real build tool (Make, Ninja, Visual Studio, Xcode), which then does the building. That happens in phases, and knowing which phase you are in explains most of CMake's surprises.

```mermaid
flowchart TB
  A[CMakeLists.txt] -->|configure| B[Cache]
  B -->|generate| C[Build files]
  C -->|build| D[Binaries]
  D -->|install| F[Install tree]
  D -.->|test| E[ctest]
  F -.->|package| G[Packages]
```

| Phase | What happens | Command |
|---|---|---|
| Configure | Runs your `CMakeLists.txt` from top to bottom. Finds the compiler and the dependencies, evaluates variables and conditions, declares the targets. Remembers the results in `CMakeCache.txt`. | `cmake -S . -B build` |
| Generate | Writes the build files for the chosen generator. Generator expressions (`$<...>`) are evaluated here, per target and per configuration. | (with configure) |
| Build | The build tool compiles and links. CMake itself only checks whether it has to configure again. | `cmake --build build` |
| Test | Runs the tests declared with `add_test`. | `ctest --test-dir build` |
| Install | Copies what `install()` names into a prefix. | `cmake --install build --prefix out` |
| Package | CPack packs the installation into archives or installers. | `cpack --config build/CPackConfig.cmake` |

> [!IMPORTANT] Configure time and build time
> `message()`, `if()` and variables run once, at configure time, long before a file is compiled. Anything that depends on the configuration being built (Debug or Release in Visual Studio) or on a target's final file name must therefore be a generator expression, which is only evaluated when the build files are written.

### Out-of-Source Builds

Everything CMake and the compiler produce goes into a build directory of its own, never next to your sources. Several build directories can live side by side, one per compiler or configuration, and deleting one is a clean start.

```tree
my_project/
├── CMakeLists.txt
├── src/
│   └── main.cpp
├── build/                   # cmake -S . -B build
│   ├── CMakeCache.txt       # Every cached variable: compiler, options, found packages
│   ├── CMakeFiles/          # CMake's own bookkeeping
│   ├── build.ninja          # The generated build files
│   └── my_app               # The results
└── build-release/           # A second, independent build
```

```bash
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Debug
cmake --build build --parallel
```

## Project Definition

Every project starts with the minimum CMake version it needs and the project itself.

```cmake
cmake_minimum_required(VERSION 3.20)
project(MyProjectName VERSION 1.0.0 LANGUAGES CXX)
```

`cmake_minimum_required` does more than check the version. It switches on the behavior (the policies) of that version, so the project behaves the same with newer versions of CMake. `project` can say more about itself.

```cmake
project(
  MyProjectName
  VERSION 1.0.0
  LANGUAGES C CXX
  DESCRIPTION "This is a sample project"
  HOMEPAGE_URL "https://example.com"
)
```

It sets variables you will use later, such as `PROJECT_NAME`, `PROJECT_VERSION` (with `PROJECT_VERSION_MAJOR`, `_MINOR`, `_PATCH`), `PROJECT_SOURCE_DIR` and `PROJECT_BINARY_DIR`.

## Variables

Every value in CMake is a string, and a list is a string with its elements separated by `;`.

### Setting and Reading Variables

```cmake
set(GREETING "Hello")                       # a string
set(SOURCES main.cpp MyClass.cpp)           # a list: "main.cpp;MyClass.cpp"
message(STATUS "${GREETING}, ${PROJECT_NAME}")

list(APPEND SOURCES AnotherClass.cpp)       # add to a list
list(LENGTH SOURCES count)                  # count = 3
unset(GREETING)
```

### Scopes

A variable lives in a scope. Each directory (`add_subdirectory`) and each function gets its own, starting as a copy of its parent's. Setting a variable changes only the current scope, unless it says otherwise.

```cmake
function(configure_things)
    set(RESULT "done")                      # only inside the function
    set(RESULT "done" PARENT_SCOPE)         # in the caller's scope
endfunction()
```

### Cache Variables and Options

Cache variables survive between runs in `CMakeCache.txt`, and they are what a user sets from the command line with `-D`. They are the settings of your project.

```cmake
option(MY_PROJECT_BUILD_TESTS "Build the tests" ON)                 # a boolean
set(MY_PROJECT_BACKEND "sqlite" CACHE STRING "The storage backend") # a string
```

```bash
cmake -S . -B build -DMY_PROJECT_BUILD_TESTS=OFF -DMY_PROJECT_BACKEND=postgres
```

> [!WARNING] The cache wins
> A cache variable is only set if it is not in the cache yet. Changing its default in `CMakeLists.txt` does nothing to an existing build directory. Change it with `-D`, or delete the build directory.

Environment variables are read with `$ENV{NAME}`, for example `$ENV{HOME}`.

### Predefined Variables

| Variable | What it holds |
|---|---|
| `CMAKE_SOURCE_DIR` | The top-level source directory |
| `CMAKE_BINARY_DIR` | The top-level build directory |
| `CMAKE_CURRENT_SOURCE_DIR` | The source directory of the `CMakeLists.txt` being read |
| `CMAKE_CURRENT_BINARY_DIR` | The build directory belonging to it |
| `CMAKE_CURRENT_LIST_DIR` | The directory of the file being read (also inside an included `.cmake` file) |
| `PROJECT_SOURCE_DIR` | The source directory of the nearest `project()` |
| `CMAKE_PROJECT_NAME` | The name of the top-level project |
| `CMAKE_CXX_COMPILER` | The full path to the C++ compiler |
| `CMAKE_C_COMPILER` | The full path to the C compiler |
| `CMAKE_CXX_COMPILER_ID` | Which compiler, such as `GNU`, `Clang` or `MSVC` |
| `CMAKE_BUILD_TYPE` | The configuration of a single-configuration build, such as `Debug` or `Release` |
| `CMAKE_PREFIX_PATH` | Directories `find_package` and `find_library` search first |
| `CMAKE_INSTALL_PREFIX` | Where `cmake --install` installs to by default |
| `WIN32`, `UNIX`, `APPLE` | Set when building for that platform |

> [!TIP] Inside a project that others include
> Prefer `PROJECT_SOURCE_DIR` and `CMAKE_CURRENT_SOURCE_DIR` over `CMAKE_SOURCE_DIR`. When your project is pulled into another one (with `add_subdirectory` or `FetchContent`), `CMAKE_SOURCE_DIR` is the other project's top, not yours.

## Control Flow

### Conditions

```cmake
if(WIN32)
    message(STATUS "Building for Windows")
elseif(CMAKE_CXX_COMPILER_ID STREQUAL "Clang")
    message(STATUS "Building with Clang")
endif()

if(MY_PROJECT_BUILD_TESTS AND NOT CMAKE_CROSSCOMPILING)
    add_subdirectory(tests)
endif()

if(CMAKE_VERSION VERSION_GREATER_EQUAL 3.25)
    # use something newer
endif()
```

Comparisons have their own words. There is `STREQUAL` for strings, `EQUAL` and `LESS` for numbers, `VERSION_LESS` for versions, `MATCHES` for regular expressions, and `DEFINED`, `EXISTS` and `IN_LIST` for what their names say.

### Loops

```cmake
foreach(name IN ITEMS core net ui)
    add_subdirectory(${name})
endforeach()

foreach(source IN LISTS SOURCES)
    message(STATUS "Compiling ${source}")
endforeach()
```

### Functions and Macros

```cmake
function(add_my_test name)
    add_executable(${name} ${name}.cpp)
    target_link_libraries(${name} PRIVATE my_lib GTest::gtest_main)
    add_test(NAME ${name} COMMAND ${name})
endfunction()

add_my_test(parser_test)
add_my_test(writer_test)
```

A function has its own scope. A macro pastes its body in place of the call and works in the caller's scope, with all the surprises that brings, so prefer functions.

### Messages

```cmake
message(STATUS "Found the backend")         # a normal note, prefixed with --
message(WARNING "Tests are disabled")       # a warning, the configuration goes on
message(FATAL_ERROR "No compiler found")    # stops the configuration
```

## Targets - the Heart of Modern CMake

A target is something the build produces (an executable, a library) or something it uses (an imported library). Everything else is a property of a target, such as its sources, its include directories, its compile options, what it links to. Modern CMake sets these per target, never globally, so that each target carries exactly what it needs.

### Executables

```cmake
add_executable(my_app main.cpp)

if(WIN32)
    target_sources(my_app PRIVATE win_main.cpp)
else()
    target_sources(my_app PRIVATE unix_main.cpp)
endif()

target_compile_features(my_app PRIVATE cxx_std_20)
```

`target_compile_features` asks for a language standard (or a single feature) and lets CMake work out the compiler's flag. The older way sets the standard as a property.

```cmake
set_target_properties(my_app PROPERTIES
    CXX_STANDARD 20
    CXX_STANDARD_REQUIRED YES
    CXX_EXTENSIONS NO
)
```

### The Kinds of Libraries

`add_library` makes seven different things, depending on its second word.

| Kind | What it is | Linked when | Typical use |
|---|---|---|---|
| `STATIC` | An archive of object files (`.a`, `.lib`) | At build time, copied into the user | Code to build into a program |
| `SHARED` | A shared library (`.so`, `.dll`, `.dylib`) | At build time, loaded at run time | Code several programs share, or a library to ship |
| `MODULE` | A shared library that is never linked | Not at all, loaded with `dlopen` / `LoadLibrary` | Plugins |
| `OBJECT` | The compiled object files, not packed into any library | Into each target that uses them directly | Compiling once for several targets |
| `INTERFACE` | Nothing to compile, only usage requirements | Its requirements pass to its users | Header-only libraries, shared settings |
| `IMPORTED` | A library that already exists, built elsewhere | Like the kind it says it is | Third-party binaries |
| `ALIAS` | Another name for a target | Like the target | `my::lib` names, the same inside and outside |

```cmake
add_library(my_static STATIC src/lib.cpp)
add_library(my_shared SHARED src/lib.cpp)
add_library(my_plugin MODULE src/plugin.cpp)
add_library(my_objects OBJECT src/lib.cpp)
add_library(my_headers INTERFACE)
add_library(my::static ALIAS my_static)
```

Without a kind, `add_library(my_lib src/lib.cpp)` builds a static library, or a shared one when the variable `BUILD_SHARED_LIBS` is `ON`. That leaves the choice to whoever builds the project.

#### Object Libraries

An object library compiles its sources once and hands the object files to other targets. The classic use is to build one set of sources into both a static and a shared library, without compiling them twice.

```mermaid
flowchart LR
  S[parser.cpp, lexer.cpp] -->|compiled once| O[core: OBJECT]
  O --> A[core_static: STATIC]
  O --> B[core_shared: SHARED]
  O --> T[core_tests: executable]
```

```cmake
add_library(core OBJECT src/parser.cpp src/lexer.cpp)
target_include_directories(core PUBLIC include)

# Shared libraries need position-independent code, so the objects must be built that way
set_target_properties(core PROPERTIES POSITION_INDEPENDENT_CODE ON)

add_library(core_static STATIC $<TARGET_OBJECTS:core>)
add_library(core_shared SHARED $<TARGET_OBJECTS:core>)
```

Since CMake 3.12, an object library can also be linked like any other library. The user then gets the object files and the usage requirements (the include directory above) in one step.

```cmake
add_executable(core_tests tests/parser_test.cpp)
target_link_libraries(core_tests PRIVATE core)
```

> [!WARNING] Object files do not travel
> The objects go only into the targets that link the object library directly. If `app` links `core_static` and `core_static` links `core`, the objects end up in `core_static`, but if `app` linked an `INTERFACE` library that links `core`, `app` would get the include directories without the objects. Link object libraries where their code belongs.

#### Interface Libraries

An interface library has nothing to compile. It carries requirements, which every target linking it receives. That is how a header-only library is described.

```cmake
add_library(json_utils INTERFACE)
target_include_directories(json_utils INTERFACE include)
target_compile_features(json_utils INTERFACE cxx_std_17)
```

It is just as useful for settings that many targets share, instead of global flags.

```cmake
add_library(project_warnings INTERFACE)
target_compile_options(project_warnings INTERFACE
    $<$<CXX_COMPILER_ID:MSVC>:/W4>
    $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall -Wextra -Wpedantic>
)

target_link_libraries(my_app PRIVATE project_warnings)
```

#### Imported Libraries

An imported target describes a library that is already built, so that it can be linked like one of your own. `find_package` creates such targets for you. When a library comes without config files, describe it yourself.

```cmake
add_library(external_lib STATIC IMPORTED)
set_target_properties(external_lib PROPERTIES
    IMPORTED_LOCATION "/path/to/libexternal.a"
    INTERFACE_INCLUDE_DIRECTORIES "/path/to/include"
)
target_link_libraries(my_app PRIVATE external_lib)
```

Use `SHARED IMPORTED` for a shared library (on Windows with `IMPORTED_IMPLIB` for its import library), and `UNKNOWN IMPORTED` when you do not know which kind the file is.

#### Module Libraries

A module library is a plugin, a shared library that no target links, which a program loads at run time.

```cmake
add_library(png_importer MODULE plugins/png_importer.cpp)
target_link_libraries(png_importer PRIVATE plugin_api)
```

### Usage Requirements - PRIVATE, PUBLIC and INTERFACE

The `target_*` commands take a keyword that says who needs a setting, the target itself, its users, or both.

| Keyword | Used to build the target | Passed on to its users |
|---|---|---|
| `PRIVATE` | Yes | No |
| `PUBLIC` | Yes | Yes |
| `INTERFACE` | No | Yes |

```cmake
add_library(network src/socket.cpp)
target_include_directories(network PUBLIC include)          # its headers: for it and its users
target_link_libraries(network PRIVATE OpenSSL::SSL)          # an implementation detail
target_compile_definitions(network INTERFACE NETWORK_USED)   # only its users see this

add_executable(client main.cpp)
target_link_libraries(client PRIVATE network)   # gets include/ and NETWORK_USED, not OpenSSL's headers
```

```mermaid
flowchart LR
  C[client] -->|PRIVATE| N[network]
  N -->|PUBLIC include/| C
  N -->|PRIVATE| S[OpenSSL::SSL]
```

As a rule of thumb, if a library's public headers include another library's headers, link that library `PUBLIC`. If only its `.cpp` files do, link it `PRIVATE`.

These are the commands that take these keywords.

| Command | Sets |
|---|---|
| `target_sources` | Source files (and, since 3.23, header file sets to install) |
| `target_include_directories` | Where headers are found |
| `target_compile_definitions` | Preprocessor definitions (`-D`) |
| `target_compile_options` | Compiler flags |
| `target_compile_features` | Language standard and features |
| `target_link_libraries` | Libraries to link, with their own requirements |
| `target_link_options` | Linker flags |

> [!CAUTION] Global commands
> `include_directories`, `add_definitions`, `add_compile_options` and `link_libraries` apply to every target in the directory and below. They work, but every target then gets everything, and nothing says why. Prefer the `target_*` commands.

## Generator Expressions

Generator expressions are evaluated when the build files are written, once per target and configuration. They are how a setting can depend on what only the build knows.

| Expression | Gives |
|---|---|
| `$<CONFIG:Debug>` | `1` in a Debug build, else `0` |
| `$<$<CONFIG:Debug>:DEBUG_MODE>` | `DEBUG_MODE` in a Debug build, else nothing |
| `$<CXX_COMPILER_ID:MSVC>` | `1` with MSVC, else `0` |
| `$<PLATFORM_ID:Windows>` | `1` on Windows, else `0` |
| `$<BUILD_INTERFACE:path>` | `path` while building this project, nothing once installed |
| `$<INSTALL_INTERFACE:path>` | `path` once installed, nothing while building |
| `$<TARGET_FILE:my_app>` | The full path of the file a target produces |
| `$<TARGET_OBJECTS:core>` | The object files of an object library |

```cmake
target_compile_definitions(my_app PRIVATE $<$<CONFIG:Debug>:DEBUG_MODE>)
target_compile_options(my_app PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/permissive->)
```

## Build Types and Configurations

| Configuration | With GCC and Clang | Meant for |
|---|---|---|
| `Debug` | `-g` | Debugging |
| `Release` | `-O3 -DNDEBUG` | Shipping |
| `RelWithDebInfo` | `-O2 -g -DNDEBUG` | Profiling, debugging optimized code |
| `MinSizeRel` | `-Os -DNDEBUG` | Small binaries |

Generators come in two kinds, and they choose the configuration at different times.

```bash
# Single-configuration (Makefiles, Ninja): chosen when configuring
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build

# Multi-configuration (Visual Studio, Xcode, Ninja Multi-Config): chosen when building
cmake -S . -B build -G "Ninja Multi-Config"
cmake --build build --config Release
```

> [!WARNING]
> With a multi-configuration generator, `CMAKE_BUILD_TYPE` is empty and `if(CMAKE_BUILD_TYPE STREQUAL Debug)` is never true. Code that must work with both uses `$<CONFIG:Debug>`.

## Finding Dependencies

```cmake
find_package(Threads REQUIRED)                          # a module CMake ships
find_package(fmt 10 CONFIG REQUIRED)                    # config files the package installed
find_library(MATH_LIB m)                                # a single library file
find_path(ZLIB_INCLUDE zlib.h)                          # a header's directory

target_link_libraries(my_app PRIVATE Threads::Threads fmt::fmt)
if(MATH_LIB)
    target_link_libraries(my_app PRIVATE ${MATH_LIB})
endif()
```

`find_package` works in two modes. In *config mode* it reads the `<Name>Config.cmake` files a package installs (that is what [publishing your own library](/articles/cmake-publish-your-own-library) produces). In *module mode* it runs a `Find<Name>.cmake` script, from CMake or from your project, that searches for the library. Both search `CMAKE_PREFIX_PATH` first.

Downloading a dependency's source with `FetchContent`, and integrating Google Test, OpenCV, Qt and more, are covered in [integrating C++ libraries](/articles/cmake-integrating-cpp-libraries).

## Testing

```cmake
enable_testing()                            # or include(CTest)

add_executable(parser_test tests/parser_test.cpp)
target_link_libraries(parser_test PRIVATE core)

add_test(NAME parser_test COMMAND parser_test)
```

```bash
ctest --test-dir build --output-on-failure
```

`add_test` registers any command as a test, which passes when the command returns 0. With a multi-configuration generator, add `-C Debug` (or the configuration you built) to `ctest`.

## Installation

`install()` says which files go where when the project is installed. `GNUInstallDirs` gives the usual directory names for the platform (`bin`, `lib` or `lib64`, `include`).

```cmake
include(GNUInstallDirs)

install(TARGETS my_app my_library
        RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR}     # executables, DLLs
        LIBRARY DESTINATION ${CMAKE_INSTALL_LIBDIR}     # shared libraries
        ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})    # static and import libraries

install(FILES my_header.h DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(DIRECTORY include/ DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
```

```bash
cmake --install build --prefix /opt/my_project
```

The trailing slash in `include/` installs the folder's contents, not the folder. To make the installed library findable with `find_package`, see [publishing your own library](/articles/cmake-publish-your-own-library).

## Presets

Instead of remembering the `-G` and `-D` of every build, describe them once in `CMakePresets.json`, next to the top-level `CMakeLists.txt`.

```json
{
  "version": 6,
  "configurePresets": [
    {
      "name": "debug",
      "generator": "Ninja",
      "binaryDir": "${sourceDir}/build/debug",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Debug" }
    },
    {
      "name": "release",
      "inherits": "debug",
      "binaryDir": "${sourceDir}/build/release",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Release" }
    }
  ],
  "buildPresets": [
    { "name": "debug", "configurePreset": "debug" },
    { "name": "release", "configurePreset": "release" }
  ]
}
```

```bash
cmake --preset release
cmake --build --preset release
```

The file belongs in version control, so everyone, and the CI, builds the same way. Personal settings go in `CMakeUserPresets.json`, which does not.

## The Command Line at a Glance

| Command | Does |
|---|---|
| `cmake -S . -B build` | Configure and generate into `build/` |
| `cmake -S . -B build -G Ninja` | The same, with a chosen generator |
| `cmake -S . -B build -DNAME=VALUE` | Set a cache variable |
| `cmake --build build --parallel` | Build, on all cores |
| `cmake --build build --target my_app` | Build one target |
| `cmake --build build --config Release` | Build one configuration (multi-config generators) |
| `cmake --build build --target clean` | Remove what was built |
| `cmake --install build --prefix out` | Install into `out/` |
| `ctest --test-dir build` | Run the tests |
| `cmake --preset release` | Configure with a preset |
| `cmake -LH build` | List the cache variables with their help |
| `cmake --fresh -S . -B build` | Configure again from an empty cache (3.24+) |
