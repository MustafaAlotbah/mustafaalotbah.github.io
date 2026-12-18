
## Three Ways to Bring In a Library

Almost every C++ project depends on someone else's library, and CMake offers three ways to bring one in. Which one fits depends on where the library comes from.

| Approach | How it works | Use it when |
|---|---|---|
| `FetchContent` | CMake downloads the library's source and builds it with your project | The library is small, or you want the exact same version everywhere |
| `find_package` | CMake finds a library that is already installed, through the config files it ships | The library comes from a package manager or an installer (apt, vcpkg, Conan, an SDK) |
| `pkg-config` | CMake reads the library's `.pc` file, which lists its headers and binaries | The library is a C library that ships `.pc` files instead of CMake config files |

The rest of this article goes through popular libraries one by one, each with the way that suits it, on **Windows** and on **Ubuntu**.

| Library | What it is for | Integrated with |
|---|---|---|
| [Google Test](#google-test) | Unit tests | `FetchContent`, or apt |
| [Catch2](#catch2) | Unit tests | Build and install, then `find_package` |
| [Google Benchmark](#google-benchmark) | Micro-benchmarks | `FetchContent`, or apt |
| [OpenCV](#opencv) | Computer vision and image processing | `find_package` |
| [pkg-config](#pkg-config) | Finding C libraries | `find_package(PkgConfig)` |
| [GStreamer](#gstreamer) | Multimedia and streaming | `pkg-config` |
| [Qt 6](#qt-6) | GUI and application framework | `find_package` |

## Google Test

Google Test is a testing framework for writing unit tests in C++.

### Integrating Google Test with FetchContent

The same on Windows and on Ubuntu. CMake fetches Google Test, builds it with your project and registers each test with CTest.

```cmake
include(FetchContent)

FetchContent_Declare(
    googletest
    GIT_REPOSITORY https://github.com/google/googletest.git
    GIT_TAG main
    OVERRIDE_FIND_PACKAGE
)
FetchContent_MakeAvailable(googletest)

include(GoogleTest)         # for gtest_discover_tests

add_executable(simple_test simple_test.cpp)
target_link_libraries(simple_test PRIVATE GTest::gtest_main)
gtest_discover_tests(simple_test)
```

> [!TIP] Pin a release
> `GIT_TAG main` builds whatever is on the main branch today. For builds that are the same tomorrow, use a release tag or a commit hash instead.

A first test, `simple_test.cpp`. `GTest::gtest_main` brings the `main` function along.

```cpp
#include <gtest/gtest.h>

TEST(HelloTest, BasicAssertions) {
    // Expect two strings not to be equal.
    EXPECT_STRNE("hello", "world");
    // Expect equality.
    EXPECT_EQ(7 * 6, 42);
}
```

<details>
<summary>On Ubuntu, from apt instead</summary>

```bash
sudo apt-get install libgtest-dev
```

Recent Ubuntu releases ship Google Test prebuilt, so `find_package` finds it and replaces the `FetchContent` block.

```cmake
find_package(GTest REQUIRED)
target_link_libraries(simple_test PRIVATE GTest::gtest_main)
```

</details>

## Catch2

Catch2 is another popular testing framework. This time we build and install it once, and let every project find it.

### Building and Installing Catch2

```bash
git clone https://github.com/catchorg/Catch2.git
cd Catch2
git checkout v3.5.2      # optional: a specific release
```

```bash
mkdir build && cd build
cmake .. -G "MinGW Makefiles"     # or "Visual Studio 17 2022"
cmake --build . --config Release  # or Debug
cmake --install . --prefix /path/to/install
```

### Using the Installed Catch2

Point `CMAKE_PREFIX_PATH` at the installation, then find the package.

```cmake
find_package(Catch2 3 REQUIRED)

add_executable(tests tests.cpp)
target_link_libraries(tests PRIVATE Catch2::Catch2WithMain)
```

> [!NOTE] Catch2 version 2
> Version 2 of Catch2 has a single target, `Catch2::Catch2`, and the test file defines `main` itself (`#define CATCH_CONFIG_MAIN`). Version 3 splits it into `Catch2::Catch2` and `Catch2::Catch2WithMain`.

## Google Benchmark

Google Benchmark measures the performance of small pieces of C++ code.

### Integrating Google Benchmark with FetchContent

```cmake
include(FetchContent)

FetchContent_Declare(
    googlebenchmark
    GIT_REPOSITORY https://github.com/google/benchmark.git
    GIT_TAG main
    OVERRIDE_FIND_PACKAGE
)
FetchContent_MakeAvailable(googlebenchmark)

add_executable(simple_benchmark simple_benchmark.cpp)
target_link_libraries(simple_benchmark PRIVATE benchmark::benchmark)
```

A benchmark, `simple_benchmark.cpp`. A benchmark is a program of its own, so it ends with `BENCHMARK_MAIN()`.

```cpp
#include <benchmark/benchmark.h>

#include <string>

static void BM_StringCreation(benchmark::State& state) {
  for (auto _ : state)
    std::string empty_string;
}
// Register the function as a benchmark
BENCHMARK(BM_StringCreation);

static void BM_StringCopy(benchmark::State& state) {
  std::string x = "hello";
  for (auto _ : state)
    std::string copy(x);
}
BENCHMARK(BM_StringCopy);

BENCHMARK_MAIN();
```

> [!WARNING] Build benchmarks in Release
> A benchmark built in Debug measures the debug build, not your code. Configure with `-DCMAKE_BUILD_TYPE=Release` (or `--config Release` with Visual Studio).

<details>
<summary>On Ubuntu, from apt instead</summary>

```bash
sudo apt-get install libbenchmark-dev
```

```cmake
find_package(benchmark REQUIRED)
target_link_libraries(simple_benchmark PRIVATE benchmark::benchmark)
```

</details>

## OpenCV

OpenCV is a library for real-time computer vision and image processing.

### OpenCV on Windows

1. Download prebuilt OpenCV binaries for MinGW, for example from [OpenCV-MinGW-Build](https://github.com/huihut/OpenCV-MinGW-Build).
2. Add their `bin` folder to `PATH`, so your program finds the DLLs at run time.
3. Tell CMake where OpenCV's config files are, and link it.

```cmake
set(OpenCV_DIR "C:/OpenCV-MinGW-Build-OpenCV-4.5.5-x64")

find_package(OpenCV REQUIRED)
target_include_directories(MyApp PRIVATE ${OpenCV_INCLUDE_DIRS})
target_link_libraries(MyApp PRIVATE ${OpenCV_LIBS})
```

> [!TIP] No hard-coded paths
> Instead of `set(OpenCV_DIR ...)` in the file, pass the path when configuring (`-DOpenCV_DIR=C:/...`) or set an environment variable `OpenCV_DIR`. `find_package` looks at both, and the `CMakeLists.txt` stays the same on every machine.

### OpenCV on Ubuntu

```bash
sudo apt-get install libopencv-dev
```

```cmake
find_package(OpenCV REQUIRED)
target_link_libraries(MyApp PRIVATE ${OpenCV_LIBS})
```

### A First OpenCV Program

`main.cpp`, the same on both systems.

```cpp
#include <opencv2/opencv.hpp>

int main() {
    // Create a window using OpenCV
    cv::namedWindow("MyWindow", cv::WINDOW_AUTOSIZE);

    // Wait for a keystroke in the window
    cv::waitKey(0);
    return 0;
}
```

## pkg-config

`pkg-config` is not a package manager but a lookup tool. A library installs a small `.pc` file that says where its headers are and what to link, and `pkg-config` reads it. Many C libraries, GStreamer among them, are found this way. CMake uses it through its `PkgConfig` module.

### pkg-config on Windows

MinGW does not come with `pkg-config`. Copy these files into your MinGW64 `bin` directory, from the [GNOME binaries](https://download.gnome.org/binaries/win32/dependencies/).

- `bin/pkg-config.exe` from [pkg-config_0.26-1_win32.zip](https://download.gnome.org/binaries/win32/dependencies/pkg-config_0.26-1_win32.zip)
- `bin/intl.dll` from [gettext-runtime_0.18.1.1-2_win32.zip](https://download.gnome.org/binaries/win32/dependencies/gettext-runtime_0.18.1.1-2_win32.zip)
- `bin/libglib-2.0-0.dll` from [glib_2.28.8-1_win32.zip](https://download.gnome.org/binaries/win32/glib/2.28/glib_2.28.8-1_win32.zip)

> [!NOTE]
> CLion's bundled toolchain and MSVC setups do not need this step.

### pkg-config on Ubuntu

```bash
sudo apt-get install pkg-config
```

### Using pkg-config from CMake

```cmake
find_package(PkgConfig REQUIRED)
pkg_check_modules(LIBNAME REQUIRED IMPORTED_TARGET libname)
target_link_libraries(MyApp PRIVATE PkgConfig::LIBNAME)
```

With `IMPORTED_TARGET`, the module creates the target `PkgConfig::LIBNAME`, which carries the include directories and the libraries, so one `target_link_libraries` is enough.

## GStreamer

GStreamer is a multimedia framework for streaming and video processing. CMake finds it through [pkg-config](#pkg-config), so set that up first.

### GStreamer on Windows

1. Install the Microsoft Visual C++ Redistributable, if it is not there yet ([vc_redist.x64.exe](https://aka.ms/vs/17/release/vc_redist.x64.exe)).
2. Install the GStreamer **runtime** and **development** installers (MSVC 64-bit) from [GStreamer's website](https://gstreamer.freedesktop.org/download/).
3. Add GStreamer's `bin` folder to `PATH`.
4. Point `PKG_CONFIG_PATH` at GStreamer's `.pc` files.

```text
PKG_CONFIG_PATH=path/to/gstreamer/1.0/msvc_x86_64/lib/pkgconfig
```

### GStreamer on Ubuntu

```bash
sudo apt-get install libgstreamer1.0-dev
```

### Using GStreamer from CMake

The same on both systems.

```cmake
find_package(PkgConfig REQUIRED)
pkg_check_modules(GSTREAMER REQUIRED IMPORTED_TARGET gstreamer-1.0>=1.4)

target_link_libraries(MyApp PRIVATE PkgConfig::GSTREAMER)
```

## Qt 6

Qt 6 is a cross-platform framework for GUI applications, with many non-GUI modules besides (networking, SQL, concurrency).

### Qt 6 on Windows

Install Qt with the [official installer](https://www.qt.io/offline-installers), then tell CMake where it is. At the project level, add Qt's CMake folder to the prefix path.

```cmake
set(CMAKE_PREFIX_PATH
    "${DEPENDENCY_FOLDER}/some_library/"
    "path/to/Qt/6.5.3/mingw_64/lib/cmake/Qt6"
)
```

### Qt 6 on Ubuntu

```bash
sudo apt-get install qt6-base-dev qt6-base-dev-tools qt6-tools-dev qt6-tools-dev-tools
```

This installs Qt Core, Gui, Widgets and the tools CMake needs. No prefix path is needed, because CMake finds the system's Qt by itself.

### Using Qt 6 from CMake

The same on both systems. Qt generates code from your sources (the meta-object compiler, resources and UI forms), so these switches must be on before the target is created.

```cmake
find_package(Qt6 REQUIRED COMPONENTS Core Gui)

# Run Qt's meta-object compiler (moc), resource compiler (rcc) and UI compiler (uic)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)
set(CMAKE_AUTOUIC ON)

add_executable(MyApp)

target_sources(MyApp PRIVATE
    source/main.cpp
    include/MyApp.h    # headers with Q_OBJECT too, so moc sees them
)
target_include_directories(MyApp PRIVATE include)

# A GUI application: no console window on Windows, an app bundle on macOS
set_target_properties(MyApp PROPERTIES
    WIN32_EXECUTABLE TRUE
    MACOSX_BUNDLE TRUE
)

target_link_libraries(MyApp PRIVATE Qt6::Core Qt6::Gui)
```

> [!IMPORTANT] Headers with Q_OBJECT
> A header that declares a class with `Q_OBJECT` must be part of the target's sources. Otherwise moc never sees it, and the build fails with undefined references to the class's `vtable` or `staticMetaObject`.

### Running and Shipping a Qt 6 Application

On **Windows**, the program needs Qt's DLLs and its platform plugin at run time.

- `Qt6Core.dll`, `Qt6Gui.dll` and the other modules you use, from `path/to/Qt/6.5.3/mingw_64/bin`
- `qwindows.dll`, from `path/to/Qt/6.5.3/mingw_64/plugins/platforms`, in a folder named `platforms` next to your executable

Qt's `windeployqt` tool collects all of them for you.

```bash
path/to/Qt/6.5.3/mingw_64/bin/windeployqt.exe MyApp.exe
```

On **Ubuntu**, the system packages provide everything while developing. To ship the application to machines without them, Qt 6.3 and later can generate a deployment step from CMake itself (`qt_generate_deploy_app_script`), which installs the Qt libraries and plugins the program uses next to it.

## Conclusion

Each library came in the way that suits where it comes from, with `FetchContent` for Google Test and Google Benchmark, an installed package and `find_package` for Catch2, OpenCV and Qt, and `pkg-config` for GStreamer. Whatever the way, the end is the same, a target to link, which brings its headers and binaries along.
